import test from 'node:test';
import assert from 'node:assert/strict';

import { createService } from '../lib/service.js';
import { emptyState, trackDownload } from '../lib/state.js';
import { createFakeChrome } from './helpers/fake-chrome.js';

const STATE_KEY = 'ephemeralPdfState';
const PAGE_URL = 'https://example.com/page';
const SECOND_PAGE_URL = 'https://example.com/other';
const DEFAULT_TABS = [
  { id: 7, url: PAGE_URL },
  { id: 8, url: SECOND_PAGE_URL },
];
const silentLogger = { error() {} };

function pdfItem(overrides = {}) {
  return {
    id: 1,
    referrer: PAGE_URL,
    mime: 'application/pdf',
    filename: '/Users/test/Downloads/report.pdf',
    ...overrides,
  };
}

function seededItem(overrides = {}) {
  return { ...pdfItem(overrides), tabId: 7 };
}

function setup(options = {}) {
  const fake = createFakeChrome({ tabs: options.tabs ?? DEFAULT_TABS, ...options });
  const service = createService(fake.chrome, {
    now: () => options.now ?? 100,
    logger: silentLogger,
  });
  service.start();
  return { chrome: fake.chrome, calls: fake.calls, data: fake.data, service };
}

function sendMessage(chrome, message) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('message response timed out')), 1000);
    chrome.runtime.onMessage.emit(message, {}, (response) => {
      clearTimeout(timer);
      resolve(response);
    });
  });
}

test('tracks a PDF by MIME and by extension', async () => {
  const { chrome, service } = setup();

  await chrome.downloads.onCreated.emit(pdfItem({ id: 1 }));
  await chrome.downloads.onCreated.emit(
    pdfItem({ id: 2, mime: 'application/octet-stream', filename: '/tmp/two.pdf' }),
  );
  await chrome.downloads.onCreated.emit(
    pdfItem({ id: 3, mime: 'text/plain', filename: '/tmp/notes.txt' }),
  );
  await service.flush();

  const state = await service.getState();
  assert.deepEqual(Object.keys(state.pdfs).sort(), ['1', '2']);
});

test('associates a download with the unique tab matching its referrer', async () => {
  const { chrome, service } = setup();

  await chrome.downloads.onCreated.emit(pdfItem({ id: 1 }));
  await service.flush();

  const state = await service.getState();
  assert.equal(state.pdfs['1'].tabId, 7);
});

test('associates a cross-origin download when its origin names one tab', async () => {
  const { chrome, service } = setup({ tabs: [{ id: 7, url: PAGE_URL }] });

  await chrome.downloads.onCreated.emit(
    pdfItem({ id: 1, referrer: 'https://example.com/', finalUrl: 'https://cdn.example.net/report.pdf' }),
  );
  await service.flush();

  const state = await service.getState();
  assert.equal(state.pdfs['1'].tabId, 7);
});

test('ignores a download whose referrer matches several tabs', async () => {
  const { chrome, service } = setup({
    tabs: [
      { id: 7, url: PAGE_URL },
      { id: 9, url: PAGE_URL },
    ],
  });

  await chrome.downloads.onCreated.emit(pdfItem({ id: 1 }));
  await service.flush();

  assert.deepEqual(await service.getState(), emptyState());
});

test('ignores a raw tabId because Chrome does not provide one', async () => {
  const { chrome, service } = setup();

  await chrome.downloads.onCreated.emit(pdfItem({ id: 4, tabId: 7, referrer: '' }));
  await service.flush();

  assert.deepEqual(await service.getState(), emptyState());
});

test('ignores a PDF with no matching tab', async () => {
  const { chrome, service } = setup();

  await chrome.downloads.onCreated.emit(pdfItem({ id: 4, referrer: 'https://unmatched.example/' }));
  await service.flush();

  assert.deepEqual(await service.getState(), emptyState());
});

test('updates the badge when tracking', async () => {
  const { chrome, calls, service } = setup();

  await chrome.downloads.onCreated.emit(pdfItem({ id: 1 }));
  await service.flush();

  assert.deepEqual(calls.badgeText.at(-1), { text: '1' });
  assert.deepEqual(calls.badgeColor.at(-1), { color: '#B3261E' });
});

test('marks complete and stores the final filename', async () => {
  const { chrome, calls, service } = setup();

  await chrome.downloads.onCreated.emit(pdfItem({ id: 1 }));
  await chrome.downloads.onChanged.emit({
    id: 1,
    state: { current: 'complete' },
    filename: { current: '/tmp/final.pdf' },
  });
  await service.flush();

  const state = await service.getState();
  assert.equal(state.pdfs['1'].completed, true);
  assert.equal(state.pdfs['1'].filename, '/tmp/final.pdf');
  assert.deepEqual(calls.removeFile, []);
});

test('removes interrupted downloads', async () => {
  const { chrome, calls, service } = setup();

  await chrome.downloads.onCreated.emit(pdfItem({ id: 1 }));
  await chrome.downloads.onChanged.emit({ id: 1, state: { current: 'interrupted' } });
  await service.flush();

  assert.deepEqual(await service.getState(), emptyState());
  assert.deepEqual(calls.removeFile, []);
});

test('updates a filename without completing the download', async () => {
  const { chrome, service } = setup();

  await chrome.downloads.onCreated.emit(pdfItem({ id: 1 }));
  await chrome.downloads.onChanged.emit({ id: 1, filename: { current: '/tmp/renamed.pdf' } });
  await service.flush();

  const state = await service.getState();
  assert.equal(state.pdfs['1'].filename, '/tmp/renamed.pdf');
  assert.equal(state.pdfs['1'].completed, false);
});

test('removes entries when history is erased', async () => {
  const { chrome, service } = setup();

  await chrome.downloads.onCreated.emit(pdfItem({ id: 1 }));
  await chrome.downloads.onErased.emit(1);
  await service.flush();

  assert.deepEqual(await service.getState(), emptyState());
});

test('restores state and badge after a service-worker restart', async () => {
  const seeded = trackDownload(emptyState(), seededItem({ id: 1 }), 100);
  const { calls, service } = setup({ storageData: { [STATE_KEY]: seeded } });

  await service.flush();

  assert.equal((await service.getState()).pdfs['1'].downloadId, 1);
  assert.deepEqual(calls.badgeText.at(-1), { text: '1' });
});

test('caps the badge at 99+', async () => {
  let seeded = emptyState();
  for (let id = 0; id < 100; id += 1) {
    seeded = trackDownload(seeded, seededItem({ id }), id);
  }

  const { calls, service } = setup({ storageData: { [STATE_KEY]: seeded } });
  await service.flush();

  assert.deepEqual(calls.badgeText.at(-1), { text: '99+' });
});

test('deletes a completed PDF when its tab closes', async () => {
  const { chrome, calls, service } = setup();

  await chrome.downloads.onCreated.emit(pdfItem({ id: 1 }));
  await chrome.downloads.onChanged.emit({
    id: 1,
    state: { current: 'complete' },
    filename: { current: '/tmp/report.pdf' },
  });
  await chrome.tabs.onRemoved.emit(7);
  await service.flush();

  assert.deepEqual(calls.removeFile, [1]);
  assert.deepEqual(calls.erase, [{ id: 1 }]);
  assert.deepEqual(await service.getState(), emptyState());
});

test('waits for an in-progress download before deleting', async () => {
  const { chrome, calls, service } = setup();

  await chrome.downloads.onCreated.emit(pdfItem({ id: 2 }));
  await chrome.tabs.onRemoved.emit(7);
  await service.flush();

  let state = await service.getState();
  assert.equal(state.pdfs['2'].deleteWhenComplete, true);
  assert.deepEqual(calls.removeFile, []);

  await chrome.downloads.onChanged.emit({
    id: 2,
    state: { current: 'complete' },
    filename: { current: '/tmp/two.pdf' },
  });
  await service.flush();

  assert.deepEqual(calls.removeFile, [2]);
  assert.deepEqual(calls.erase, [{ id: 2 }]);
  state = await service.getState();
  assert.deepEqual(state, emptyState());
});

test('keeps a PDF when the user asks', async () => {
  const { chrome, calls, service } = setup();

  await chrome.downloads.onCreated.emit(pdfItem({ id: 3 }));
  const response = await sendMessage(chrome, { type: 'KEEP_DOWNLOAD', downloadId: 3 });
  await service.flush();

  assert.equal(response.ok, true);
  assert.deepEqual(response.state, emptyState());
  assert.deepEqual(calls.removeFile, []);
});

test('keeps one PDF from a closed tab before completion', async () => {
  const { chrome, calls, service } = setup();

  await chrome.downloads.onCreated.emit(pdfItem({ id: 4 }));
  await chrome.tabs.onRemoved.emit(7);
  await sendMessage(chrome, { type: 'KEEP_DOWNLOAD', downloadId: 4 });
  await chrome.downloads.onChanged.emit({
    id: 4,
    state: { current: 'complete' },
    filename: { current: '/tmp/four.pdf' },
  });
  await service.flush();

  assert.deepEqual(calls.removeFile, []);
  assert.deepEqual(await service.getState(), emptyState());
});

test('deletes all PDFs from one tab and none from another', async () => {
  const { chrome, calls, service } = setup();

  await chrome.downloads.onCreated.emit(pdfItem({ id: 5 }));
  await chrome.downloads.onCreated.emit(pdfItem({ id: 6 }));
  await chrome.downloads.onCreated.emit(pdfItem({ id: 7, referrer: SECOND_PAGE_URL }));
  for (const id of [5, 6, 7]) {
    await chrome.downloads.onChanged.emit({ id, state: { current: 'complete' } });
  }
  await chrome.tabs.onRemoved.emit(7);
  await service.flush();

  assert.deepEqual(calls.removeFile, [5, 6]);
  const state = await service.getState();
  assert.deepEqual(Object.keys(state.pdfs), ['7']);
});

test('ignores tab closure with no tracked PDFs', async () => {
  const { chrome, calls, service } = setup();

  await chrome.tabs.onRemoved.emit(99);
  await service.flush();

  assert.deepEqual(calls.removeFile, []);
  assert.deepEqual(await service.getState(), emptyState());
});

test('does not delete a file that is still unmarked', async () => {
  const { chrome, calls, service } = setup();

  await chrome.downloads.onCreated.emit(pdfItem({ id: 8 }));
  await chrome.downloads.onChanged.emit({ id: 8, state: { current: 'complete' } });
  await service.flush();

  assert.deepEqual(calls.removeFile, []);
  assert.equal((await service.getState()).pdfs['8'].completed, true);
});

test('treats a missing file as already deleted', async () => {
  const { chrome, calls, service } = setup({ removeFileError: new Error('File not found') });

  await chrome.downloads.onCreated.emit(pdfItem({ id: 9 }));
  await chrome.downloads.onChanged.emit({ id: 9, state: { current: 'complete' } });
  await chrome.tabs.onRemoved.emit(7);
  await service.flush();

  assert.deepEqual(calls.erase, [{ id: 9 }]);
  assert.deepEqual(await service.getState(), emptyState());
});

test('keeps deleting other PDFs when erasing one fails', async () => {
  const { chrome, calls, service } = setup({
    eraseError: (id) => (id === 5 ? new Error('erase failed') : null),
  });

  await chrome.downloads.onCreated.emit(pdfItem({ id: 5 }));
  await chrome.downloads.onCreated.emit(pdfItem({ id: 6 }));
  for (const id of [5, 6]) {
    await chrome.downloads.onChanged.emit({ id, state: { current: 'complete' } });
  }
  await chrome.tabs.onRemoved.emit(7);
  await service.flush();

  assert.deepEqual(calls.removeFile, [5, 6]);
  assert.deepEqual(calls.erase, [{ id: 5 }, { id: 6 }]);
  assert.deepEqual(await service.getState(), emptyState());
  assert.deepEqual(calls.badgeText.at(-1), { text: '' });
});

test('retains tracking on other removal errors', async () => {
  const { chrome, calls, service } = setup({ removeFileError: new Error('Access denied') });

  await chrome.downloads.onCreated.emit(pdfItem({ id: 9 }));
  await chrome.downloads.onChanged.emit({ id: 9, state: { current: 'complete' } });
  await chrome.tabs.onRemoved.emit(7);
  await service.flush();

  assert.deepEqual(calls.removeFile, [9]);
  assert.deepEqual(calls.erase, []);
  assert.equal((await service.getState()).pdfs['9'].deleteWhenComplete, true);
});

test('GET_STATE returns current state', async () => {
  const { chrome, service } = setup();

  await chrome.downloads.onCreated.emit(pdfItem({ id: 10 }));
  const response = await sendMessage(chrome, { type: 'GET_STATE' });

  assert.equal(response.ok, true);
  assert.equal(response.state.pdfs['10'].downloadId, 10);
  await service.flush();
});

test('KEEP_DOWNLOAD rejects an invalid id', async () => {
  const { chrome } = setup();

  const response = await sendMessage(chrome, { type: 'KEEP_DOWNLOAD', downloadId: 'nope' });

  assert.deepEqual(response, { ok: false, error: 'Invalid download id' });
});

test('ignores malformed messages', async () => {
  const { chrome, service } = setup();

  const results = await chrome.runtime.onMessage.emit({ type: 'NOPE' }, {}, () => {});
  await service.flush();

  assert.deepEqual(results, [false]);
  assert.deepEqual(await service.getState(), emptyState());
});
