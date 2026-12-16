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

export function matchesFilePath(filename, url) {
  const path = filePathFromUrl(url);
  if (path === null || typeof filename !== 'string' || filename === '') {
    return false;
  }

  return normalizePath(filename) === path;
}

export function findViewerDownload(state, url) {
  if (filePathFromUrl(url) === null || !state || !state.pdfs) {
    return null;
  }

  const matches = Object.values(state.pdfs).filter(
    (entry) => entry && entry.kind === 'pdf' && matchesFilePath(entry.filename, url),
  );

  if (matches.length !== 1 || !Number.isInteger(matches[0].downloadId)) {
    return null;
  }

  return matches[0].downloadId;
}
