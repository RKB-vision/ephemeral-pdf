import test from 'node:test';
import assert from 'node:assert/strict';

import { findReferrerTabId } from '../lib/tab-match.js';

const PAGE = 'https://example.com/page';

function tab(overrides = {}) {
  return { id: 7, url: PAGE, ...overrides };
}

test('finds the only tab whose URL matches the referrer', () => {
  assert.equal(findReferrerTabId([tab()], PAGE), 7);
});

test('matches a tab that is still navigating by pending URL', () => {
  const pending = tab({ url: undefined, pendingUrl: PAGE });

  assert.equal(findReferrerTabId([pending], PAGE), 7);
});

test('ignores URL fragments when matching', () => {
  assert.equal(findReferrerTabId([tab()], `${PAGE}#section`), 7);
  assert.equal(findReferrerTabId([tab({ url: `${PAGE}#section` })], PAGE), 7);
});

test('normalizes default ports and trailing slashes', () => {
  assert.equal(
    findReferrerTabId([tab({ url: 'https://example.com:443/page' })], 'https://example.com/page'),
    7,
  );
});

test('falls back to the origin when the referrer is origin-only', () => {
  assert.equal(
    findReferrerTabId([tab({ url: 'https://example.com/other/page' })], 'https://example.com/'),
    7,
  );
});

test('does not fall back to the origin when the referrer has a path', () => {
  assert.equal(
    findReferrerTabId([tab({ url: 'https://example.com/other/page' })], 'https://example.com/page'),
    null,
  );
});

test('does not fall back to the origin when the referrer has a query or fragment', () => {
  assert.equal(
    findReferrerTabId([tab({ url: 'https://example.com/other/page' })], 'https://example.com/?q=1'),
    null,
  );
  assert.equal(
    findReferrerTabId([tab({ url: 'https://example.com/other/page' })], 'https://example.com/#top'),
    null,
  );
});

test('returns null when several tabs share an origin-only referrer', () => {
  assert.equal(
    findReferrerTabId(
      [tab({ url: 'https://example.com/one' }), tab({ id: 8, url: 'https://example.com/two' })],
      'https://example.com/',
    ),
    null,
  );
});

test('returns null when the referrer matches no tab', () => {
  assert.equal(findReferrerTabId([tab()], 'https://other.example/page'), null);
});

test('returns null when several tabs match the referrer', () => {
  assert.equal(findReferrerTabId([tab(), tab({ id: 8 })], PAGE), null);
});

test('returns null for missing or non-web referrers', () => {
  assert.equal(findReferrerTabId([tab()], ''), null);
  assert.equal(findReferrerTabId([tab()], undefined), null);
  assert.equal(findReferrerTabId([tab()], 'not a url'), null);
  assert.equal(findReferrerTabId([tab()], 'chrome-extension://abc/page.html'), null);
  assert.equal(findReferrerTabId([tab()], 'file:///Users/test/page.html'), null);
});

test('ignores tabs without a usable id', () => {
  assert.equal(findReferrerTabId([tab({ id: -1 })], PAGE), null);
  assert.equal(findReferrerTabId([tab({ id: '7' })], PAGE), null);
});
