import test from 'node:test';
import assert from 'node:assert/strict';

import { buildPopupView, displayFilename } from '../lib/popup-view.js';
import {
  emptyState,
  markComplete,
  markTabClosed,
  trackDownload,
} from '../lib/state.js';

function pdfItem(overrides = {}) {
  return {
    id: 1,
    tabId: 7,
    mime: 'application/pdf',
    filename: '/Users/test/Downloads/report.pdf',
    ...overrides,
  };
}

function docxItem(overrides = {}) {
  return {
    id: 1,
    tabId: 7,
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    filename: '/Users/test/Downloads/notes.docx',
    ...overrides,
  };
}

test('shows the empty message', () => {
  assert.deepEqual(buildPopupView(emptyState()), {
    count: 0,
    items: [],
    emptyMessage: 'No temporary files are currently active.',
  });
});

test('extracts the basename from macOS and Windows paths', () => {
  assert.equal(displayFilename('/Users/a/Downloads/report.pdf'), 'report.pdf');
  assert.equal(displayFilename('C:\\Users\\a\\report.pdf'), 'report.pdf');
});

test('falls back for an empty filename', () => {
  assert.equal(displayFilename(''), 'Untitled file');
});

test('lists DOCX entries with the same status labels', () => {
  let state = trackDownload(emptyState(), docxItem({ id: 1 }), 100);
  state = markComplete(state, 1, '/Users/test/Downloads/notes.docx');

  const [item] = buildPopupView(state).items;
  assert.equal(item.filename, 'notes.docx');
  assert.equal(item.statusLabel, 'Will be deleted when its tab closes');
});

test('sorts newest first', () => {
  let state = emptyState();
  state = trackDownload(state, pdfItem({ id: 1 }), 100);
  state = trackDownload(state, pdfItem({ id: 2 }), 200);

  assert.deepEqual(
    buildPopupView(state).items.map((item) => item.downloadId),
    [2, 1],
  );
});

test('labels download states', () => {
  let downloading = trackDownload(emptyState(), pdfItem({ id: 1 }), 100);
  assert.equal(buildPopupView(downloading).items[0].statusLabel, 'Downloading…');

  let complete = markComplete(downloading, 1);
  assert.equal(
    buildPopupView(complete).items[0].statusLabel,
    'Will be deleted when its tab closes',
  );

  const closing = markTabClosed(complete, 7);
  assert.equal(buildPopupView(closing).items[0].statusLabel, 'Deleting…');
});

test('labels a closed tab during download', () => {
  let state = trackDownload(emptyState(), pdfItem({ id: 1 }), 100);
  state = markTabClosed(state, 7);

  assert.equal(
    buildPopupView(state).items[0].statusLabel,
    'Will be deleted when the download finishes',
  );
});

test('preserves the full path for a title attribute', () => {
  const state = trackDownload(
    emptyState(),
    pdfItem({ id: 1, filename: '/Users/a/Downloads/report.pdf' }),
    100,
  );
  const [item] = buildPopupView(state).items;

  assert.equal(item.filename, 'report.pdf');
  assert.equal(item.fullPath, '/Users/a/Downloads/report.pdf');
});
