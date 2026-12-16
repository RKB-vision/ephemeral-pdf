import {
  countTracked,
  getDownloadKind,
  getReadyDeletions,
  getViewerDownloads,
  markComplete,
  markTabClosed,
  markViewerLeft,
  markViewerOpened,
  normalizeState,
  removeDownload,
  trackDownload,
  updateFilename,
} from './state.js';
import { findReferrerTabId } from './tab-match.js';
import { findViewerDownload, matchesFilePath } from './viewer-match.js';

const STATE_KEY = 'ephemeralPdfState';
const BADGE_COLOR = '#B3261E';

export function isMissingFileError(error) {
  const message = String(error?.message ?? error).toLowerCase();
  return (
    message.includes('not found') ||
    message.includes('no such file') ||
    message.includes('does not exist')
  );
}

export function createService(chromeApi, { now = Date.now, logger = console } = {}) {
  let started = false;
  let statePromise = null;
  let queue = Promise.resolve();
  let firstError = null;

  function enqueue(operation) {
    const run = queue.then(operation);
    queue = run.catch((error) => {
      firstError ??= error;
      logger.error?.('Ephemeral Files: background operation failed', error);
    });
    return run;
  }

  async function loadState() {
    if (!statePromise) {
      statePromise = chromeApi.storage.session
        .get(STATE_KEY)
        .then((result) => normalizeState(result?.[STATE_KEY]));
    }
    return statePromise;
  }

  async function syncBadge(state) {
    const count = countTracked(state);
    const text = count === 0 ? '' : count > 99 ? '99+' : String(count);
    const title =
      count === 0
        ? 'Ephemeral Files'
        : `${count} temporary file${count === 1 ? '' : 's'} — click to keep`;

    await chromeApi.action.setBadgeBackgroundColor({ color: BADGE_COLOR });
    await chromeApi.action.setBadgeText({ text });
    await chromeApi.action.setTitle({ title });
  }

  async function persist(state) {
    statePromise = Promise.resolve(state);
    await chromeApi.storage.session.set({ [STATE_KEY]: state });
    await syncBadge(state);
  }

  async function deleteAndPersist(state, downloadId) {
    try {
      await chromeApi.downloads.removeFile(downloadId);
    } catch (error) {
      if (!isMissingFileError(error)) {
        logger.error?.('Ephemeral Files: could not remove file', downloadId, error);
        return state;
      }
    }

    try {
      await chromeApi.downloads.erase({ id: downloadId });
    } catch (error) {
      // The file is already gone. A failed history erase must not strand this
      // entry or stop other PDFs from the same tab from being deleted.
      logger.error?.('Ephemeral Files: could not erase download history', downloadId, error);
    }

    const next = removeDownload(state, downloadId);
    await persist(next);
    return next;
  }

  function mutate(mutator) {
    return enqueue(async () => {
      const state = await loadState();
      const next = mutator(state);
      await persist(next);
      return next;
    });
  }

  function onCreated(item) {
    return enqueue(async () => {
      const state = await loadState();
      if (getDownloadKind(item) === null) {
        return state;
      }

      // Chrome's DownloadItem has no tabId. Attribute the download to the one
      // open tab whose URL matches the referrer, and ignore ambiguous cases.
      const tabs = await chromeApi.tabs.query({});
      const tabId = findReferrerTabId(tabs, item.referrer);
      if (tabId === null) {
        return state;
      }

      const next = trackDownload(state, { ...item, tabId }, now());
      await persist(next);
      return next;
    });
  }

  function onChanged(delta) {
    if (!delta || !Number.isInteger(delta.id)) {
      return Promise.resolve();
    }

    return enqueue(async () => {
      let state = await loadState();
      const downloadId = delta.id;
      const filename = delta.filename?.current;

      if (delta.state?.current === 'interrupted') {
        state = removeDownload(state, downloadId);
        await persist(state);
        return state;
      }

      if (delta.state?.current === 'complete') {
        state = markComplete(state, downloadId, filename);
        await persist(state);

        const entry = state.pdfs[String(downloadId)];
        if (entry?.completed && entry.deleteWhenComplete) {
          state = await deleteAndPersist(state, downloadId);
        }
        return state;
      }

      if (typeof filename === 'string') {
        state = updateFilename(state, downloadId, filename);
      }

      await persist(state);
      return state;
    });
  }

  function onErased(downloadId) {
    if (!Number.isInteger(downloadId)) {
      return Promise.resolve();
    }

    return mutate((state) => removeDownload(state, downloadId));
  }

  function onTabRemoved(tabId) {
    return enqueue(async () => {
      let state = await loadState();
      state = markTabClosed(state, tabId);
      await persist(state);

      for (const downloadId of getReadyDeletions(state)) {
        const entry = state.pdfs[String(downloadId)];
        if (!entry?.completed || !entry.deleteWhenComplete) {
          continue;
        }
        try {
          state = await deleteAndPersist(state, downloadId);
        } catch (error) {
          logger.error?.('Ephemeral Files: could not delete download', downloadId, error);
        }
      }

      return state;
    });
  }

  function onTabUpdated(tabId, changeInfo, tab) {
    if (!Number.isInteger(tabId) || tabId < 0) {
      return Promise.resolve();
    }

    return enqueue(async () => {
      const state = await loadState();
      const url = changeInfo?.url ?? tab?.url ?? tab?.pendingUrl;
      if (typeof url !== 'string' || url === '') {
        return state;
      }

      let next = state;
      const detached = [];
      for (const downloadId of getViewerDownloads(state, tabId)) {
        const entry = state.pdfs[String(downloadId)];
        if (!matchesFilePath(entry.filename, url)) {
          next = markViewerLeft(next, downloadId, tabId);
          detached.push(downloadId);
        }
      }

      const downloadId = findViewerDownload(next, url);
      if (downloadId !== null) {
        next = markViewerOpened(next, downloadId, tabId);
      }

      if (next === state) {
        return state;
      }

      await persist(next);

      for (const id of detached) {
        const entry = next.pdfs[String(id)];
        if (!entry?.completed || !entry.deleteWhenComplete) {
          continue;
        }
        try {
          next = await deleteAndPersist(next, id);
        } catch (error) {
          logger.error?.('Ephemeral Files: could not delete download', id, error);
        }
      }

      return next;
    });
  }

  function onMessage(message, sender, sendResponse) {
    if (!message || typeof message !== 'object') {
      return false;
    }

    if (message.type === 'GET_STATE') {
      flush()
        .then(() => loadState())
        .then((state) => sendResponse({ ok: true, state }))
        .catch((error) => {
          logger.error?.('Ephemeral Files: could not read state', error);
          sendResponse({ ok: false, error: String(error) });
        });
      return true;
    }

    if (message.type === 'KEEP_DOWNLOAD') {
      if (!Number.isInteger(message.downloadId)) {
        sendResponse({ ok: false, error: 'Invalid download id' });
        return false;
      }

      mutate((state) => removeDownload(state, message.downloadId))
        .then((state) => sendResponse({ ok: true, state }))
        .catch((error) => {
          logger.error?.('Ephemeral Files: could not keep download', error);
          sendResponse({ ok: false, error: String(error) });
        });
      return true;
    }

    return false;
  }

  function start() {
    if (started) {
      return;
    }
    started = true;

    chromeApi.downloads.onCreated.addListener(onCreated);
    chromeApi.downloads.onChanged.addListener(onChanged);
    chromeApi.downloads.onErased.addListener(onErased);
    chromeApi.tabs.onRemoved.addListener(onTabRemoved);
    chromeApi.tabs.onUpdated.addListener(onTabUpdated);
    chromeApi.runtime.onMessage.addListener(onMessage);

    enqueue(async () => {
      await syncBadge(await loadState());
    });
  }

  function stop() {
    if (!started) {
      return;
    }
    started = false;

    chromeApi.downloads.onCreated.removeListener(onCreated);
    chromeApi.downloads.onChanged.removeListener(onChanged);
    chromeApi.downloads.onErased.removeListener(onErased);
    chromeApi.tabs.onRemoved.removeListener(onTabRemoved);
    chromeApi.tabs.onUpdated.removeListener(onTabUpdated);
    chromeApi.runtime.onMessage.removeListener(onMessage);
  }

  async function flush() {
    await queue;
    if (firstError) {
      const error = firstError;
      firstError = null;
      throw error;
    }
  }

  async function getState() {
    await flush();
    return loadState();
  }

  return { start, stop, flush, getState };
}
