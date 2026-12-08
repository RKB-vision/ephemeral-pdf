import {
  countTracked,
  markComplete,
  normalizeState,
  removeDownload,
  trackDownload,
  updateFilename,
} from './state.js';

const STATE_KEY = 'ephemeralPdfState';
const BADGE_COLOR = '#B3261E';

export function createService(chromeApi, { now = Date.now, logger = console } = {}) {
  let started = false;
  let statePromise = null;
  let queue = Promise.resolve();
  let firstError = null;

  function enqueue(operation) {
    const run = queue.then(operation);
    queue = run.catch((error) => {
      firstError ??= error;
      logger.error?.('Ephemeral PDF: background operation failed', error);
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
        ? 'Ephemeral PDF'
        : `${count} temporary PDF${count === 1 ? '' : 's'} — click to keep`;

    await chromeApi.action.setBadgeBackgroundColor({ color: BADGE_COLOR });
    await chromeApi.action.setBadgeText({ text });
    await chromeApi.action.setTitle({ title });
  }

  async function persist(state) {
    statePromise = Promise.resolve(state);
    await chromeApi.storage.session.set({ [STATE_KEY]: state });
    await syncBadge(state);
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
      const next = trackDownload(state, item, now());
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
      } else if (delta.state?.current === 'complete') {
        state = markComplete(state, downloadId, filename);
      } else if (typeof filename === 'string') {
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

  function start() {
    if (started) {
      return;
    }
    started = true;

    chromeApi.downloads.onCreated.addListener(onCreated);
    chromeApi.downloads.onChanged.addListener(onChanged);
    chromeApi.downloads.onErased.addListener(onErased);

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
