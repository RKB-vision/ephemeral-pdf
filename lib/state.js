const STATE_VERSION = 1;
const PDF_MIME = 'application/pdf';
const DOCX_MIME =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeViewerTabIds(value) {
  if (!Array.isArray(value)) {
    return [];
  }

  const ids = new Set();
  for (const id of value) {
    if (Number.isInteger(id) && id >= 0) {
      ids.add(id);
    }
  }
  return [...ids];
}

export function emptyState() {
  return { version: STATE_VERSION, pdfs: {} };
}

export function normalizeState(value) {
  if (!isPlainObject(value) || !isPlainObject(value.pdfs)) {
    return emptyState();
  }

  const pdfs = {};
  for (const [key, candidate] of Object.entries(value.pdfs)) {
    if (!isPlainObject(candidate)) {
      continue;
    }

    const downloadId = Number(candidate.downloadId ?? key);
    if (!Number.isInteger(downloadId)) {
      continue;
    }

    const kind = candidate.kind === 'docx' ? 'docx' : 'pdf';
    pdfs[String(downloadId)] = {
      downloadId,
      kind,
      tabId: Number.isInteger(candidate.tabId) ? candidate.tabId : -1,
      filename: typeof candidate.filename === 'string' ? candidate.filename : '',
      mime: typeof candidate.mime === 'string' ? candidate.mime : '',
      completed: Boolean(candidate.completed),
      deleteWhenComplete: Boolean(candidate.deleteWhenComplete),
      viewerTabIds: kind === 'pdf' ? normalizeViewerTabIds(candidate.viewerTabIds) : [],
      createdAt: Number.isFinite(candidate.createdAt) ? candidate.createdAt : 0,
    };
  }

  return { version: STATE_VERSION, pdfs };
}

export function getDownloadKind(item) {
  if (!isPlainObject(item)) {
    return null;
  }

  const mime = typeof item.mime === 'string' ? item.mime.toLowerCase().split(';')[0].trim() : '';
  const filename = typeof item.filename === 'string' ? item.filename.toLowerCase() : '';

  if (mime === PDF_MIME) {
    return 'pdf';
  }
  if (mime === DOCX_MIME) {
    return 'docx';
  }
  if (filename.endsWith('.pdf')) {
    return 'pdf';
  }
  if (filename.endsWith('.docx')) {
    return 'docx';
  }
  return null;
}

export function isPdfDownload(item) {
  return getDownloadKind(item) === 'pdf';
}

export function trackDownload(state, item, now) {
  const kind = getDownloadKind(item);

  if (
    kind === null ||
    !Number.isInteger(item.id) ||
    !Number.isInteger(item.tabId) ||
    item.tabId < 0
  ) {
    return state;
  }

  const entry = {
    downloadId: item.id,
    kind,
    tabId: item.tabId,
    filename: typeof item.filename === 'string' ? item.filename : '',
    mime: typeof item.mime === 'string' ? item.mime : '',
    completed: false,
    deleteWhenComplete: false,
    viewerTabIds: [],
    createdAt: now,
  };

  return {
    ...state,
    version: STATE_VERSION,
    pdfs: { ...state.pdfs, [String(item.id)]: entry },
  };
}

export function markComplete(state, downloadId, filename) {
  const key = String(downloadId);
  const entry = state.pdfs[key];
  if (!entry) {
    return state;
  }

  const nextFilename = typeof filename === 'string' ? filename : entry.filename;
  if (entry.completed && entry.filename === nextFilename) {
    return state;
  }

  return {
    ...state,
    pdfs: {
      ...state.pdfs,
      [key]: { ...entry, completed: true, filename: nextFilename },
    },
  };
}

export function updateFilename(state, downloadId, filename) {
  const key = String(downloadId);
  const entry = state.pdfs[key];
  if (!entry || entry.filename === filename) {
    return state;
  }

  return {
    ...state,
    pdfs: { ...state.pdfs, [key]: { ...entry, filename } },
  };
}

export function removeDownload(state, downloadId) {
  const key = String(downloadId);
  if (!state.pdfs[key]) {
    return state;
  }

  const pdfs = { ...state.pdfs };
  delete pdfs[key];
  return { ...state, pdfs };
}

export function markViewerOpened(state, downloadId, tabId) {
  const key = String(downloadId);
  const entry = state.pdfs[key];

  if (!entry || entry.kind !== 'pdf' || !Number.isInteger(tabId) || tabId < 0) {
    return state;
  }

  if (entry.viewerTabIds.includes(tabId) && !entry.deleteWhenComplete) {
    return state;
  }

  const viewerTabIds = entry.viewerTabIds.includes(tabId)
    ? entry.viewerTabIds
    : [...entry.viewerTabIds, tabId];

  return {
    ...state,
    pdfs: {
      ...state.pdfs,
      [key]: { ...entry, viewerTabIds, deleteWhenComplete: false },
    },
  };
}

export function markViewerLeft(state, downloadId, tabId) {
  const key = String(downloadId);
  const entry = state.pdfs[key];

  if (
    !entry ||
    entry.kind !== 'pdf' ||
    !Number.isInteger(tabId) ||
    tabId < 0 ||
    !entry.viewerTabIds.includes(tabId)
  ) {
    return state;
  }

  const viewerTabIds = entry.viewerTabIds.filter((id) => id !== tabId);
  return {
    ...state,
    pdfs: {
      ...state.pdfs,
      [key]: {
        ...entry,
        viewerTabIds,
        deleteWhenComplete: viewerTabIds.length === 0 ? true : entry.deleteWhenComplete,
      },
    },
  };
}

export function getViewerDownloads(state, tabId) {
  return Object.values(state.pdfs)
    .filter((entry) => entry.kind === 'pdf' && entry.viewerTabIds?.includes(tabId))
    .map((entry) => entry.downloadId)
    .filter(Number.isInteger);
}

export function markTabClosed(state, tabId) {
  let changed = false;
  const pdfs = {};

  for (const [key, entry] of Object.entries(state.pdfs)) {
    if (entry.viewerTabIds.length > 0) {
      const viewerTabIds = entry.viewerTabIds.filter((id) => id !== tabId);

      if (viewerTabIds.length === entry.viewerTabIds.length) {
        pdfs[key] = entry;
        continue;
      }

      pdfs[key] = {
        ...entry,
        viewerTabIds,
        deleteWhenComplete: viewerTabIds.length === 0 ? true : entry.deleteWhenComplete,
      };
      changed = true;
      continue;
    }

    if (entry.tabId === tabId && !entry.deleteWhenComplete) {
      pdfs[key] = { ...entry, deleteWhenComplete: true };
      changed = true;
    } else {
      pdfs[key] = entry;
    }
  }

  return changed ? { ...state, pdfs } : state;
}

export function getTrackedDownloads(state) {
  return Object.values(state.pdfs).sort((a, b) => b.createdAt - a.createdAt);
}

export function getReadyDeletions(state) {
  return Object.values(state.pdfs)
    .filter((entry) => entry.completed && entry.deleteWhenComplete)
    .map((entry) => entry.downloadId)
    .sort((a, b) => a - b);
}

export function countTracked(state) {
  return Object.keys(state.pdfs).length;
}
