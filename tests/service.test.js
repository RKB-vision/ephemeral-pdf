import test from 'node:test';
import assert from 'node:assert/strict';

import { createService } from '../lib/service.js';
import { emptyState, trackDownload } from '../lib/state.js';
import { createFakeChrome } from './helpers/fake-chrome.js';

const STATE_KEY = 'ephemeralPdfState';
const silentLogger = { error() {} };

function pdfItem(overrides = {}) {
  return {
    id: 1,
    tabId: 7,
    mime: 'application/pdf',
    filename: '/Users/test/Downloads/report.pdf',
    ...overrides,
  };
}

function setup(options = {}) {
  const fake = createFakeChrome(options);
  const service = createService(fake.chrome, {
    now: () => options.now ?? 100,
    logger: silentLogger,
  });
  service.start();
  return { chrome: fake.chrome, calls: fake.calls, data: fake.data, service };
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

test('ignores a PDF with no tab', async () => {
  const { chrome, service } = setup();

  await chrome.downloads.onCreated.emit(pdfItem({ id: 4, tabId: -1 }));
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
  const seeded = trackDownload(emptyState(), pdfItem({ id: 1 }), 100);
  const { calls, service } = setup({ storageData: { [STATE_KEY]: seeded } });

  await service.flush();

  assert.equal((await service.getState()).pdfs['1'].downloadId, 1);
  assert.deepEqual(calls.badgeText.at(-1), { text: '1' });
});

test('caps the badge at 99+', async () => {
  let seeded = emptyState();
  for (let id = 0; id < 100; id += 1) {
    seeded = trackDownload(seeded, pdfItem({ id }), id);
  }

  const { calls, service } = setup({ storageData: { [STATE_KEY]: seeded } });
  await service.flush();

  assert.deepEqual(calls.badgeText.at(-1), { text: '99+' });
});
