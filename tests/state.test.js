import test from 'node:test';
import assert from 'node:assert/strict';

import {
  countTracked,
  emptyState,
  getDownloadKind,
  getReadyDeletions,
  getTrackedDownloads,
  isPdfDownload,
  markComplete,
  markTabClosed,
  markViewerLeft,
  markViewerOpened,
  normalizeState,
  removeDownload,
  trackDownload,
  updateFilename,
} from '../lib/state.js';

const DOCX_MIME =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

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
    mime: DOCX_MIME,
    filename: '/Users/test/Downloads/notes.docx',
    ...overrides,
  };
}

test('tracks only PDFs with a valid tab', () => {
  let state = emptyState();
  state = trackDownload(state, pdfItem({ id: 1 }), 100);
  state = trackDownload(state, pdfItem({ id: 2, mime: 'text/plain', filename: 'report.PDF' }), 101);
  state = trackDownload(state, pdfItem({ id: 3, mime: 'text/plain', filename: 'notes.txt' }), 102);
  state = trackDownload(state, pdfItem({ id: 4, tabId: -1 }), 103);

  assert.deepEqual(Object.keys(state.pdfs), ['1', '2']);
});

test('tracks MIME and filename independently', () => {
  let state = emptyState();
  state = trackDownload(
    state,
    pdfItem({ id: 1, mime: 'application/octet-stream', filename: 'report.pdf' }),
    100,
  );
  state = trackDownload(state, pdfItem({ id: 2, mime: 'application/pdf', filename: '' }), 101);

  assert.deepEqual(Object.keys(state.pdfs), ['1', '2']);
});

test('defaults filename when Chrome has not supplied one', () => {
  let state = emptyState();
  state = trackDownload(state, { id: 1, tabId: 7, mime: 'application/pdf' }, 100);

  assert.equal(state.pdfs['1'].filename, '');
});

test('recognizes MIME parameters', () => {
  assert.equal(
    isPdfDownload(pdfItem({ mime: 'application/pdf; charset=binary', filename: '' })),
    true,
  );
});

test('identifies PDF and DOCX downloads by MIME or extension', () => {
  assert.equal(getDownloadKind(pdfItem()), 'pdf');
  assert.equal(getDownloadKind(docxItem()), 'docx');
  assert.equal(
    getDownloadKind(docxItem({ mime: `${DOCX_MIME.toUpperCase()}; charset=binary`, filename: '' })),
    'docx',
  );
  assert.equal(
    getDownloadKind(pdfItem({ mime: 'application/octet-stream', filename: '/tmp/notes.DOCX' })),
    'docx',
  );
  assert.equal(
    getDownloadKind(pdfItem({ mime: 'text/plain', filename: '/tmp/notes.txt' })),
    null,
  );
  assert.equal(
    getDownloadKind(pdfItem({ mime: 'application/msword', filename: '/tmp/legacy.doc' })),
    null,
  );
});

test('tracks DOCX entries with their kind and ignores other documents', () => {
  let state = emptyState();
  state = trackDownload(state, docxItem({ id: 1 }), 100);
  state = trackDownload(state, docxItem({ id: 2, mime: 'application/msword', filename: 'old.doc' }), 101);
  state = trackDownload(state, docxItem({ id: 3, mime: 'application/octet-stream', filename: 'brief.DOCX' }), 102);

  assert.deepEqual(Object.keys(state.pdfs), ['1', '3']);
  assert.equal(state.pdfs['1'].kind, 'docx');
  assert.equal(state.pdfs['3'].kind, 'docx');
});

test('normalizes legacy entries as PDFs and clears viewers from DOCX entries', () => {
  const legacy = normalizeState({ pdfs: { 1: { downloadId: 1, tabId: 7 } } });
  assert.equal(legacy.pdfs['1'].kind, 'pdf');

  const docx = normalizeState({
    pdfs: { 2: { downloadId: 2, tabId: 7, kind: 'docx', viewerTabIds: [99] } },
  });
  assert.equal(docx.pdfs['2'].kind, 'docx');
  assert.deepEqual(docx.pdfs['2'].viewerTabIds, []);
});

test('DOCX entries ignore viewer tabs and use the originating-tab rule', () => {
  let state = trackDownload(emptyState(), docxItem({ id: 1, tabId: 7 }), 100);

  assert.equal(markViewerOpened(state, 1, 99), state);

  state = markTabClosed(state, 7);
  assert.equal(state.pdfs['1'].deleteWhenComplete, true);
});

test('marks completion and final filename', () => {
  const tracked = trackDownload(emptyState(), pdfItem(), 100);
  const state = markComplete(tracked, 1, '/Users/test/Downloads/final.pdf');

  assert.equal(state.pdfs['1'].completed, true);
  assert.equal(state.pdfs['1'].filename, '/Users/test/Downloads/final.pdf');
  assert.equal(tracked.pdfs['1'].completed, false);
});

test('ignores completion for an untracked id', () => {
  const tracked = trackDownload(emptyState(), pdfItem(), 100);

  assert.deepEqual(markComplete(tracked, 999, '/tmp/other.pdf'), tracked);
});

test('updates filename without changing completion', () => {
  const tracked = trackDownload(emptyState(), pdfItem(), 100);
  const state = updateFilename(tracked, 1, '/Users/test/Downloads/renamed.pdf');

  assert.equal(state.pdfs['1'].filename, '/Users/test/Downloads/renamed.pdf');
  assert.equal(state.pdfs['1'].completed, false);
});

test('removes interrupted downloads', () => {
  let state = emptyState();
  state = trackDownload(state, pdfItem({ id: 1 }), 100);
  state = trackDownload(state, pdfItem({ id: 2 }), 101);
  state = removeDownload(state, 1);

  assert.deepEqual(Object.keys(state.pdfs), ['2']);
});

test('marks every DOCX from a closed tab for deletion', () => {
  let state = emptyState();
  state = trackDownload(state, docxItem({ id: 1, tabId: 7 }), 100);
  state = trackDownload(state, docxItem({ id: 2, tabId: 7 }), 101);
  state = trackDownload(state, docxItem({ id: 3, tabId: 8 }), 102);

  state = markTabClosed(state, 7);

  assert.equal(state.pdfs['1'].deleteWhenComplete, true);
  assert.equal(state.pdfs['2'].deleteWhenComplete, true);
  assert.equal(state.pdfs['3'].deleteWhenComplete, false);
});

test('closing the source tab leaves PDFs tracked and undeleted', () => {
  let state = emptyState();
  state = trackDownload(state, pdfItem({ id: 1, tabId: 7 }), 100);
  state = trackDownload(state, pdfItem({ id: 2, tabId: 7 }), 101);
  state = markComplete(state, 1);
  state = markComplete(state, 2);

  assert.equal(markTabClosed(state, 7), state);
  assert.equal(state.pdfs['1'].deleteWhenComplete, false);
  assert.equal(state.pdfs['2'].deleteWhenComplete, false);
});

test('returns only completed downloads marked for deletion', () => {
  let state = emptyState();
  state = trackDownload(state, docxItem({ id: 1, tabId: 7 }), 100);
  state = trackDownload(state, docxItem({ id: 2, tabId: 9 }), 101);
  state = trackDownload(state, pdfItem({ id: 3, tabId: 8 }), 102);
  state = trackDownload(state, docxItem({ id: 4, tabId: 7 }), 103);

  state = markComplete(state, 1);
  state = markComplete(state, 2);
  state = markComplete(state, 3);
  state = markTabClosed(state, 7);
  state = markTabClosed(state, 8);

  assert.deepEqual(getReadyDeletions(state), [1]);
});

test('sorts tracked downloads newest first', () => {
  let state = emptyState();
  state = trackDownload(state, pdfItem({ id: 1 }), 100);
  state = trackDownload(state, pdfItem({ id: 2 }), 200);
  state = trackDownload(state, pdfItem({ id: 3 }), 300);

  assert.deepEqual(
    getTrackedDownloads(state).map((entry) => entry.downloadId),
    [3, 2, 1],
  );
});

test('counts every tracked PDF', () => {
  let state = emptyState();
  state = trackDownload(state, pdfItem({ id: 1 }), 100);
  state = trackDownload(state, pdfItem({ id: 2 }), 101);
  state = markComplete(state, 2);

  assert.equal(countTracked(state), 2);
});

test('normalizes missing or corrupt state', () => {
  const expected = { version: 1, pdfs: {} };

  assert.deepEqual(normalizeState(undefined), expected);
  assert.deepEqual(normalizeState(null), expected);
  assert.deepEqual(normalizeState({}), expected);
  assert.deepEqual(normalizeState({ pdfs: null }), expected);
});

test('normalizes viewer tabs to an empty list', () => {
  const state = normalizeState({ pdfs: { 1: { downloadId: 1, tabId: 7 } } });
  assert.deepEqual(state.pdfs['1'].viewerTabIds, []);
});

test('records a viewer tab idempotently and cancels a pending deletion', () => {
  let state = trackDownload(emptyState(), pdfItem({ id: 1, tabId: 7 }), 100);
  state = { ...state, pdfs: { 1: { ...state.pdfs['1'], deleteWhenComplete: true } } };
  state = markViewerOpened(state, 1, 99);
  assert.deepEqual(state.pdfs['1'].viewerTabIds, [99]);
  assert.equal(state.pdfs['1'].deleteWhenComplete, false);
  assert.equal(markViewerOpened(state, 1, 99), state);
});

test('closing a viewer keeps the PDF while other viewers remain', () => {
  let state = trackDownload(emptyState(), pdfItem({ id: 1, tabId: 7 }), 100);
  state = markViewerOpened(state, 1, 99);
  state = markViewerOpened(state, 1, 100);
  state = markTabClosed(state, 99);
  assert.deepEqual(state.pdfs['1'].viewerTabIds, [100]);
  assert.equal(state.pdfs['1'].deleteWhenComplete, false);
});

test('closing the last viewer marks the PDF for deletion', () => {
  let state = trackDownload(emptyState(), pdfItem({ id: 1, tabId: 7 }), 100);
  state = markViewerOpened(state, 1, 99);
  state = markTabClosed(state, 99);
  assert.deepEqual(state.pdfs['1'].viewerTabIds, []);
  assert.equal(state.pdfs['1'].deleteWhenComplete, true);
});

test('closing the originating tab is ignored while a viewer is open', () => {
  let state = trackDownload(emptyState(), pdfItem({ id: 1, tabId: 7 }), 100);
  state = markViewerOpened(state, 1, 99);
  assert.equal(markTabClosed(state, 7), state);
});

test('leaving a viewer marks the PDF when no viewers remain', () => {
  let state = trackDownload(emptyState(), pdfItem({ id: 1, tabId: 7 }), 100);
  state = markViewerOpened(state, 1, 99);
  state = markViewerLeft(state, 1, 99);
  assert.deepEqual(state.pdfs['1'].viewerTabIds, []);
  assert.equal(state.pdfs['1'].deleteWhenComplete, true);
  assert.equal(markViewerLeft(state, 1, 99), state);
});

test('leaving one viewer keeps other viewers and does not mark for deletion', () => {
  let state = trackDownload(emptyState(), pdfItem({ id: 1, tabId: 7 }), 100);
  state = markViewerOpened(state, 1, 99);
  state = markViewerOpened(state, 1, 100);
  state = markViewerLeft(state, 1, 99);
  assert.deepEqual(state.pdfs['1'].viewerTabIds, [100]);
  assert.equal(state.pdfs['1'].deleteWhenComplete, false);
});

test('a PDF survives its source tab closing and deletes when a later viewer closes', () => {
  let state = trackDownload(emptyState(), pdfItem({ id: 1, tabId: 7 }), 100);
  state = markComplete(state, 1);
  state = markTabClosed(state, 7);
  assert.equal(state.pdfs['1'].deleteWhenComplete, false);

  state = markViewerOpened(state, 1, 99);
  state = markTabClosed(state, 99);
  assert.equal(state.pdfs['1'].deleteWhenComplete, true);
});
