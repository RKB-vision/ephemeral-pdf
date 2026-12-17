import { countTracked, getTrackedDownloads } from './state.js';

const EMPTY_MESSAGE = 'No temporary files are currently active.';

export function displayFilename(filename) {
  if (typeof filename !== 'string' || filename.trim() === '') {
    return 'Untitled file';
  }

  const basename = filename.split(/[\\/]/).filter(Boolean).pop();
  return basename || 'Untitled file';
}

function statusLabel(entry) {
  if (entry.completed) {
    if (entry.deleteWhenComplete) {
      return 'Deleting…';
    }

    return entry.kind === 'docx'
      ? 'Will be deleted when its download tab closes'
      : 'Will be deleted when its viewer tab closes';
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
