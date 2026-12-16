import test from 'node:test';
import assert from 'node:assert/strict';

import { filePathFromUrl, findViewerDownload } from '../lib/viewer-match.js';

test('extracts a POSIX path from a local file URL', () => {
  assert.equal(
    filePathFromUrl('file:///Users/test/Downloads/report%20final.pdf'),
    '/Users/test/Downloads/report final.pdf',
  );
});

test('rejects non-file and malformed URLs', () => {
  assert.equal(filePathFromUrl('https://example.com/report.pdf'), null);
  assert.equal(filePathFromUrl('file:not-a-url'), null);
  assert.equal(filePathFromUrl(undefined), null);
});

test('finds the one tracked PDF matching a file URL', () => {
  const state = {
    pdfs: {
      1: { downloadId: 1, kind: 'pdf', completed: true, filename: '/Users/test/Downloads/report.pdf' },
      2: { downloadId: 2, kind: 'pdf', completed: true, filename: '/Users/test/Downloads/other.pdf' },
      3: { downloadId: 3, kind: 'pdf', completed: false, filename: '/Users/test/Downloads/in-progress.pdf' },
      4: { downloadId: 4, kind: 'docx', completed: true, filename: '/Users/test/Downloads/notes.docx' },
    },
  };
  assert.equal(findViewerDownload(state, 'file:///Users/test/Downloads/report.pdf'), 1);
  assert.equal(findViewerDownload(state, 'file:///Users/test/Downloads/in-progress.pdf'), 3);
  assert.equal(findViewerDownload(state, 'file:///Users/test/Downloads/missing.pdf'), null);
  assert.equal(findViewerDownload(state, 'file:///Users/test/Downloads/notes.docx'), null);
});
