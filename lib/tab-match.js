function parseWebUrl(value) {
  if (typeof value !== 'string' || value === '') {
    return null;
  }

  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return null;
  }

  return url;
}

function comparableUrl(value) {
  const url = parseWebUrl(value);
  if (url === null) {
    return null;
  }

  url.hash = '';
  return url.href;
}

function originOf(value) {
  return parseWebUrl(value)?.origin ?? null;
}

function isOriginOnly(url) {
  return url.pathname === '/' && url.search === '' && url.hash === '';
}

function hasUsableId(tab) {
  return Boolean(tab) && Number.isInteger(tab.id) && tab.id >= 0;
}

export function findReferrerTabId(tabs, referrer) {
  const targetUrl = parseWebUrl(referrer);
  if (targetUrl === null || !Array.isArray(tabs)) {
    return null;
  }

  const target = comparableUrl(referrer);
  const exactMatches = tabs.filter(
    (tab) =>
      hasUsableId(tab) &&
      (comparableUrl(tab.url) === target || comparableUrl(tab.pendingUrl) === target),
  );

  if (exactMatches.length > 0) {
    return exactMatches.length === 1 ? exactMatches[0].id : null;
  }

  // Cross-origin downloads are normally trimmed to an origin-only referrer.
  // In that case, a single tab on that origin is a safe attribution.
  if (!isOriginOnly(targetUrl)) {
    return null;
  }

  const originMatches = tabs.filter(
    (tab) =>
      hasUsableId(tab) &&
      (originOf(tab.url) === targetUrl.origin || originOf(tab.pendingUrl) === targetUrl.origin),
  );

  return originMatches.length === 1 ? originMatches[0].id : null;
}
