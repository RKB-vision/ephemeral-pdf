function normalizePath(path) {
  return String(path)
    .replace(/\\/g, '/')
    .replace(/^\/([A-Za-z]:)/, '$1')
    .replace(/\/+$/, '');
}

export function filePathFromUrl(url) {
  if (typeof url !== 'string' || !url.startsWith('file://')) {
    return null;
  }

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'file:') {
    return null;
  }

  try {
    return normalizePath(decodeURIComponent(parsed.pathname)) || null;
  } catch {
    return null;
  }
}

export function findViewerDownload(state, url) {
  const path = filePathFromUrl(url);
  if (path === null || !state || !state.pdfs) {
    return null;
  }

  const matches = Object.values(state.pdfs).filter(
    (entry) =>
      entry &&
      typeof entry.filename === 'string' &&
      entry.filename !== '' &&
      normalizePath(entry.filename) === path,
  );

  if (matches.length !== 1 || !Number.isInteger(matches[0].downloadId)) {
    return null;
  }

  return matches[0].downloadId;
}
