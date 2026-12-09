# Viewer-tab Deletion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move a downloaded PDF's deletion trigger from the originating page tab to its local Chrome PDF viewer tab once the file is opened.

**Architecture:** The service worker already owns session state and serializes all events through one queue. Add a `viewerTabIds` list to each tracked PDF, watch `tabs.onUpdated` for `file:` URLs matching a tracked download's absolute filename, and change tab-close handling so deletion waits until the last recorded viewer tab closes. Pure helpers own URL/path matching and state transitions; the popup and deletion pipeline stay unchanged.

**Tech Stack:** Manifest V3, vanilla JavaScript ES modules, Node's built-in test runner.

**Spec:** [docs/superpowers/specs/2026-12-09-viewer-tab-deletion-design.md](../specs/2026-12-09-viewer-tab-deletion-design.md)

## Global Constraints

- Manifest V3; permissions remain exactly `downloads`, `tabs`, `storage`.
- No `host_permissions`, no content scripts, no injection into Chrome's PDF viewer.
- State key remains `ephemeralPdfState` in `chrome.storage.session`; version stays `1`.
- Existing entries without `viewerTabIds` normalize to `[]`.
- Deletion order remains `downloads.removeFile(id)` then `downloads.erase({ id })`.
- Keep remains final: a kept entry is removed from tracking and never deleted.
- Badge count is the number of tracked PDFs, capped at `99+`, color `#B3261E`.
- Popup empty copy remains `No temporary PDFs are currently active.`
- Minimum Chrome 102; no runtime npm dependencies.
- Viewer attribution uses only the `file:` tab URL already visible with `tabs`; no setting changes for users.

## Review Focus

- A tracked PDF opened in Chrome's viewer must survive closing the original page tab — Task 2 service test.
- Closing the last viewer tab must delete the file and erase its history — Task 2 service test.
- Two viewer tabs of the same PDF require both to close before deletion — Task 2 service test.
- A viewer opened while deletion is pending (origin tab closed mid-download) must cancel that pending deletion until the viewer closes — Task 2 service test.
- Non-`file:` URLs and unrelated local paths must never create a viewer association (no wrong-file deletion) — Task 1 helper tests and Task 2 service test.

---

### Task 1: Viewer-tab state model

**Files:**
- Modify: `lib/state.js`
- Test: `tests/state.test.js`

**Interfaces:**
- Consumes: `emptyState()`, `normalizeState(value)`, `trackDownload(state, item, now)`, `markTabClosed(state, tabId)`, `removeDownload(state, downloadId)`.
- Produces: `markViewerOpened(state, downloadId, tabId) -> State`; each entry gains `viewerTabIds: number[]`.

- [ ] **Step 1: Write failing tests in `tests/state.test.js`**

Add tests with these exact assertions:

```js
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

test('entries without viewers keep the originating-tab rule', () => {
  let state = trackDownload(emptyState(), pdfItem({ id: 1, tabId: 7 }), 100);
  state = markTabClosed(state, 7);
  assert.equal(state.pdfs['1'].deleteWhenComplete, true);
});
```

Import `markViewerOpened` in the test file. Existing tests must still pass unchanged.

- [ ] **Step 2: Run the state tests to verify they fail**

Run: `npm test -- tests/state.test.js`
Expected: FAIL because `markViewerOpened` is not exported and `viewerTabIds` is absent.

- [ ] **Step 3: Implement the state changes in `lib/state.js`**

- Add `viewerTabIds: number[]` to entries created by `trackDownload`, defaulting to `[]`.
- In `normalizeState`, set `viewerTabIds` to the unique, non-negative integer ids from `candidate.viewerTabIds`, or `[]` when missing/invalid.
- Export `markViewerOpened(state, downloadId, tabId)`: returns `state` unchanged for an unknown id or if the id is already present and `deleteWhenComplete` is false; otherwise appends the id (without duplicates) and sets `deleteWhenComplete = false`.
- Change `markTabClosed(state, tabId)`: with a non-empty `viewerTabIds`, remove `tabId` and mark for deletion only when the list becomes empty; otherwise keep the existing `entry.tabId === tabId` rule.
- Keep all reducers pure and preserve object identity when nothing changes.

- [ ] **Step 4: Run the state tests to verify they pass**

Run: `npm test -- tests/state.test.js`
Expected: all state tests pass.

- [ ] **Step 5: Commit**

```bash
git add lib/state.js tests/state.test.js
git commit -m "feat: record PDF viewer tabs in session state"
```

---

### Task 2: Detect viewer tabs and wire deletion

**Files:**
- Create: `lib/viewer-match.js`
- Create: `tests/viewer-match.test.js`
- Modify: `lib/service.js`
- Modify: `tests/service.test.js`
- Modify: `tests/helpers/fake-chrome.js`

**Interfaces:**
- Consumes: `markViewerOpened(state, downloadId, tabId)` from Task 1; `loadState()`, `persist(state)`, `enqueue(fn)`, `start()`, `stop()` in `lib/service.js`; `createService(chromeApi, { now, logger })`.
- Produces: `filePathFromUrl(url) -> string | null`, `findViewerDownload(state, url) -> number | null`; service handles `tabs.onUpdated(tabId, changeInfo, tab)` and registers/removes that listener with the other listeners.

- [ ] **Step 1: Write failing helper tests in `tests/viewer-match.test.js`**

```js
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

test('finds the one tracked download matching a file URL', () => {
  const state = {
    pdfs: {
      1: { downloadId: 1, completed: true, filename: '/Users/test/Downloads/report.pdf' },
      2: { downloadId: 2, completed: true, filename: '/Users/test/Downloads/other.pdf' },
      3: { downloadId: 3, completed: false, filename: '/Users/test/Downloads/in-progress.pdf' },
    },
  };
  assert.equal(findViewerDownload(state, 'file:///Users/test/Downloads/report.pdf'), 1);
  assert.equal(findViewerDownload(state, 'file:///Users/test/Downloads/in-progress.pdf'), 3);
  assert.equal(findViewerDownload(state, 'file:///Users/test/Downloads/missing.pdf'), null);
});
```

- [ ] **Step 2: Run helper tests to verify they fail**

Run: `npm test -- tests/viewer-match.test.js`
Expected: FAIL because `lib/viewer-match.js` does not exist.

- [ ] **Step 3: Implement `lib/viewer-match.js`**

- Export `filePathFromUrl(url)`: accept only `file:` URLs; decode the URL pathname; return `null` for non-strings, malformed URLs, and other protocols. Normalize a leading `/C:/` drive form to `C:/` and strip trailing slashes.
- Export `findViewerDownload(state, url)`: return the `downloadId` when exactly one tracked entry's `filename` normalizes to the same path (completion status does not matter); return `null` otherwise, including zero or multiple matches.
- Normalize both paths with backslashes converted to `/`; do not change case (POSIX paths are case-sensitive).

- [ ] **Step 4: Run helper tests to verify they pass**

Run: `npm test -- tests/viewer-match.test.js`
Expected: all helper tests pass.

- [ ] **Step 5: Add a fake `tabs.onUpdated` event**

In `tests/helpers/fake-chrome.js`, add `onUpdated: createEvent()` inside `tabs` and record nothing else. Existing fake APIs stay unchanged.

- [ ] **Step 6: Write failing service tests in `tests/service.test.js`**

Use a completed seeded entry with `filename: '/Users/test/Downloads/report.pdf'`, `tabId: 7`, and the file URL `file:///Users/test/Downloads/report.pdf`. Seed with `trackDownload(emptyState(), { ...seededItem({ id: 1 }), filename: '/Users/test/Downloads/report.pdf' }, 100)` followed by `markComplete`. Emit viewer events with `chrome.tabs.onUpdated.emit(tabId, { url: FILE_URL }, { url: FILE_URL })`.

Add these tests with these assertions:

```js
test('keeps a PDF when its origin tab closes after a viewer opens', async () => {
  // seed completed entry, emit viewer 99, emit tabRemoved(7)
  assert.deepEqual(calls.removeFile, []);
  assert.equal(state.pdfs['1'].deleteWhenComplete, false);
  assert.deepEqual(state.pdfs['1'].viewerTabIds, [99]);
});

test('deletes a PDF when its last viewer tab closes', async () => {
  // seed, viewer 99, tabRemoved(99)
  assert.deepEqual(calls.removeFile, [1]);
  assert.deepEqual(calls.erase, [{ id: 1 }]);
  assert.deepEqual(await service.getState(), emptyState());
});

test('waits for every viewer tab of the same PDF', async () => {
  // seed, viewers 99 and 100, close 99, then close 100
  assert.deepEqual(calls.removeFile, []); // after 99
  assert.deepEqual(calls.removeFile, [1]); // after 100
});

test('cancels pending deletion when a viewer opens mid-download', async () => {
  // seed in-progress entry, tabRemoved(7), viewer 99, onChanged complete
  assert.deepEqual(calls.removeFile, []);
  assert.equal(state.pdfs['1'].deleteWhenComplete, false);
  // then tabRemoved(99)
  assert.deepEqual(calls.removeFile, [1]);
});

test('ignores non-file URLs and unrelated paths', async () => {
  // emit https URL and file:///tmp/other.pdf
  assert.deepEqual(state.pdfs['1'].viewerTabIds, []);
});

test('a kept PDF is not associated with a later viewer tab', async () => {
  // KEEP_DOWNLOAD first, then viewer event, then tabRemoved(99)
  assert.deepEqual(calls.removeFile, []);
  assert.deepEqual(await service.getState(), emptyState());
});
```

Import `markComplete` and `emptyState` as needed. Existing service tests must pass unchanged.

- [ ] **Step 7: Run the service tests to verify they fail**

Run: `npm test -- tests/service.test.js`
Expected: FAIL because the service does not register or handle `tabs.onUpdated`.

- [ ] **Step 8: Wire `tabs.onUpdated` in `lib/service.js`**

- Import `findViewerDownload` from `./viewer-match.js` and `markViewerOpened` from `./state.js`.
- Add `onTabUpdated(tabId, changeInfo, tab)`: ignore non-integer/negative ids; inside `enqueue`, load state, take `changeInfo?.url ?? tab?.url ?? tab?.pendingUrl`, call `findViewerDownload`, return the state unchanged when there is no match or `markViewerOpened` returns the same state, otherwise `persist(next)`.
- Register `chromeApi.tabs.onUpdated.addListener(onTabUpdated)` in `start()` and `removeListener` in `stop()`, next to `tabs.onRemoved`.
- Do not change deletion order, badge, popup, or message handling.

- [ ] **Step 9: Run all tests and syntax checks**

Run: `npm test`
Expected: all tests pass.
Run: `npm run check`
Expected: exit code 0. Add `lib/viewer-match.js` to the check script in `package.json` in this step.

- [ ] **Step 10: Commit**

```bash
git add lib/viewer-match.js lib/service.js package.json tests/viewer-match.test.js tests/service.test.js tests/helpers/fake-chrome.js
git commit -m "feat: delete PDFs after their viewer tabs close"
```

---

### Task 3: Documentation and live verification

**Files:**
- Modify: `README.md`
- Modify: `docs/superpowers/plans/2026-12-08-ephemeral-pdf.md` (amendment note only)

**Interfaces:**
- Consumes: all behavior from Tasks 1–2.
- Produces: a loadable extension whose documented behavior matches the new trigger.

- [ ] **Step 1: Update README**

Under Behavior, replace the tab-close rule with: "Closing the originating tab deletes a PDF that was never opened. Once you open the downloaded PDF in Chrome, deletion waits until the last viewer tab for that file closes." Add bullets: multiple viewer tabs all must close; Keep still leaves the file. Under Limitations, add: opening the file in another application is not detected; a PDF only viewed from a web URL and never downloaded is not tracked.

- [ ] **Step 2: Add an amendment note to the original plan**

Append a short "Amendment 2026-12-09: viewer-tab trigger" section pointing at this plan and the design. Do not rewrite the old task steps.

- [ ] **Step 3: Run all automated checks**

Run: `npm test`
Expected: all tests pass.
Run: `npm run check`
Expected: exit code 0.

- [ ] **Step 4: Live Chrome verification**

1. Load the folder unpacked in Chrome (`chrome://extensions` → Developer mode → Load unpacked).
2. Download a PDF from a page; badge shows `1`.
3. Open the downloaded PDF in Chrome (for example from the Downloads page).
4. Close the original page tab while the PDF viewer stays open; the file and history entry remain and the badge still shows `1`.
5. Close the PDF viewer tab; the file and history entry are removed and the badge clears.
6. Repeat, clicking **Keep** after opening the PDF; close the viewer and confirm the file remains.
7. Open the same PDF in two viewer tabs; close one (file remains) and the other (file removed).

- [ ] **Step 5: Commit**

```bash
git add README.md docs/superpowers/plans/2026-12-08-ephemeral-pdf.md
git commit -m "docs: document viewer-tab deletion behavior"
```

---

## Self-Review

- Spec coverage: local file detection, viewer association, last-viewer deletion, original-tab fallback, multiple viewers, pending-deletion cancellation, Keep, and no-extra-permissions are all assigned to tasks.
- Step scan: each step names one file/command and a checkable result; helper and reducer bodies are only specified where the signature and tests leave a choice.
- Type consistency: `viewerTabIds: number[]`, `findViewerDownload(state, url) -> number | null`, `markViewerOpened(state, downloadId, tabId) -> State`, and `onTabUpdated(tabId, changeInfo, tab)` are used identically in every task.
- Review Focus: all five risky inputs have named tests in Tasks 1–2.
- Proportion: the plan is shorter than the code it describes and contains no full implementation transcript.
