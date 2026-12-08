import { countTracked, getTrackedDownloads } from './state.js';

const EMPTY_MESSAGE = 'No temporary PDFs are currently active.';

export function displayFilename(filename) {
  if (typeof filename !== 'string' || filename.trim() === '') {
    return 'Untitled PDF';
  }

  const basename = filename.split(/[\\/]/).filter(Boolean).pop();
  return basename || 'Untitled PDF';
}

function statusLabel(entry) {
  if (entry.completed) {
    return entry.deleteWhenComplete
      ? 'Deleting…'
      : 'Will be deleted when its tab closes';
  }

  return entry.deleteWhenComplete
    ? 'Will be deleted when the download finishes'
    : 'Downloading…';
}

export function buildPopupView(state) {
  const items = getTrackedDownloads(state).map((entry) => ({
    downloadId: entry.downloadId,
    filename: displayFilename(entry.filename),
    fullPath: entry.filename,
    statusLabel: statusLabel(entry),
  }));

  return {
    count: countTracked(state),
    items,
    emptyMessage: items.length === 0 ? EMPTY_MESSAGE : null,
  };
}
