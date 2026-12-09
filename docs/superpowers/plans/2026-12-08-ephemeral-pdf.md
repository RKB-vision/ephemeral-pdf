# Ephemeral PDF Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a Manifest V3 extension that deletes downloaded PDFs when their originating tab closes unless the user keeps them.

**Architecture:** A background service worker owns all tracking state in `chrome.storage.session`, serializes download/tab/message events through one queue, and updates the toolbar badge. A popup reads state from the service worker and sends a keep message. No content scripts or host permissions.

**Tech Stack:** Manifest V3, vanilla JavaScript ES modules, HTML, CSS, Node's built-in test runner, Python/Pillow only for one-time icon generation.

**Spec:** [docs/superpowers/specs/2026-12-08-ephemeral-pdf-design.md](../specs/2026-12-08-ephemeral-pdf-design.md)

## Global Constraints

- Manifest V3, minimum Chrome 102.
- Permissions exactly: `downloads`, `tabs`, `storage`.
- No `host_permissions`, no content scripts.
- State key: `ephemeralPdfState` in `chrome.storage.session`.
- Runtime code has zero npm dependencies.
- Track only PDFs attributable to exactly one open tab: its `referrer` must match one tab's `url` or `pendingUrl` after fragment normalization.
- Badge count caps at `99+`; badge color is `#B3261E`.
- Deletion order: `downloads.removeFile(id)`, then `downloads.erase({ id })`.
- Popup empty copy: `No temporary PDFs are currently active.`
- Keep is final: a kept download is removed from tracking and never deleted by this extension.

## Review Focus

- A PDF download with no unambiguous tab association must be ignored, not guessed from the active tab.
- A tab closed while its PDF is still downloading must cause deletion only after the download completes.
- Keeping a PDF must remove tracking and leave both the file and history entry intact.
- A cancelled or interrupted download must be untracked without calling `removeFile`.
- Multiple PDFs from one tab must all be deleted, without touching PDFs from another tab.

Each line has a test in the owning task below.

---

### Task 1: Tracker State Model

**Files:**
- Create: `package.json`
- Create: `.gitignore`
- Create: `lib/state.js`
- Test: `tests/state.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `emptyState(): State`
  - `normalizeState(value: unknown): State`
  - `isPdfDownload(item: DownloadItemLike): boolean`
  - `trackDownload(state: State, item: DownloadItemLike, now: number): State`
  - `markComplete(state: State, downloadId: number, filename?: string): State`
  - `updateFilename(state: State, downloadId: number, filename: string): State`
  - `removeDownload(state: State, downloadId: number): State`
  - `markTabClosed(state: State, tabId: number): State`
  - `getTrackedDownloads(state: State): TrackedPdf[]` — newest first.
  - `getReadyDeletions(state: State): number[]`
  - `countTracked(state: State): number`

- [ ] **Step 1: Write the failing state tests**

Create `tests/state.test.js` with `node:test` and `node:assert/strict`. Use a helper:

```js
function pdfItem(overrides = {}) {
  return {
    id: 1,
    tabId: 7,
    mime: 'application/pdf',
    filename: '/Users/test/Downloads/report.pdf',
    ...overrides,
  };
}
```

Tests and assertions:

- `tracks only PDFs with a valid tab`: MIME PDF and `.PDF` filename are tracked; `text/plain`, `.txt`, and `tabId: -1` are ignored.
- `tracks MIME and filename independently`: `mime: 'application/octet-stream', filename: 'report.pdf'` is tracked; `mime: 'application/pdf', filename: ''` is tracked.
- `defaults filename when Chrome has not supplied one`: tracked entry filename is `''`; popup formatting handles it later.
- `marks completion and final filename`: completed becomes `true`; final filename replaces the initial value.
- `ignores completion for an untracked id`: state is unchanged.
- `updates filename without changing completion`: the filename changes, `completed` stays `false`.
- `removes interrupted downloads`: `removeDownload` drops the entry; other entries survive.
- `marks every PDF from a closed tab for deletion`: two entries share tab `7`, one shares tab `8`; only the two tab-`7` entries get `deleteWhenComplete: true`.
- `returns only completed downloads marked for deletion`: ready ids are `[1, 3]` for completed + marked entries; downloading + marked and completed + unmarked are excluded.
- `sorts tracked downloads newest first`: `createdAt` 300, 100, 200 renders ids `[3, 1, 2]`.
- `counts every tracked PDF`: counts downloading and completed entries.
- `normalizes missing or corrupt state`: `undefined`, `null`, `{}`, and `{ pdfs: null }` become `{ version: 1, pdfs: {} }`.

- [ ] **Step 2: Run the state tests to verify they fail**

Run: `npm test -- tests/state.test.js`
Expected: FAIL because `lib/state.js` does not exist or exports are missing.

- [ ] **Step 3: Create project metadata and implement `lib/state.js`**

`package.json`:

```json
{
  "name": "ephemeral-pdf",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "node --test",
    "check": "node --check background.js && node --check popup.js && node --check lib/state.js && node --check lib/service.js && node --check lib/popup-view.js"
  }
}
```

`.gitignore` contains `.DS_Store`, `node_modules/`, and `*.crdownload`.

Implement `lib/state.js` with the exact exports above. Use this state shape:

```js
{
  version: 1,
  pdfs: {
    '12': {
      downloadId: 12,
      tabId: 7,
      filename: '/Users/test/Downloads/report.pdf',
      mime: 'application/pdf',
      completed: false,
      deleteWhenComplete: false,
      createdAt: 100
    }
  }
}
```

Rules:

- `isPdfDownload` lowercases MIME, strips parameters after `;`, and accepts `application/pdf`; it also lowercases filename and accepts a trailing `.pdf`.
- `trackDownload` ignores invalid items and leaves state unchanged. Otherwise it adds an entry keyed by `String(item.id)`.
- All reducer functions return new objects and never mutate the input.
- `getTrackedDownloads` returns `Object.values(state.pdfs)` sorted by `createdAt` descending.

- [ ] **Step 4: Run the state tests to verify they pass**

Run: `npm test -- tests/state.test.js`
Expected: all state tests pass.

- [ ] **Step 5: Commit**

```bash
git add package.json .gitignore lib/state.js tests/state.test.js
git commit -m "feat: add PDF tracking state model"
```

---

### Task 2: Download Lifecycle and Badge

**Files:**
- Create: `lib/service.js`
- Create: `background.js`
- Create: `tests/helpers/fake-chrome.js`
- Test: `tests/service.test.js`

**Interfaces:**
- Consumes: all exports from `lib/state.js`.
- Produces:
  - `createService(chromeApi, { now = Date.now, logger = console } = {})`
  - Service methods: `start()`, `stop()`, `flush()`, `getState()`.
  - State is persisted at `chrome.storage.session` key `ephemeralPdfState`.
- `background.js` imports `createService`, calls `start()`, and does nothing else.

- [ ] **Step 1: Write the fake Chrome helper**

`tests/helpers/fake-chrome.js` exports `createFakeChrome(options = {})` with:

- `downloads.onCreated`, `downloads.onChanged`, `downloads.onErased` fake events.
- `tabs.onRemoved` fake event.
- `runtime.onMessage` fake event.
- `downloads.removeFile` and `downloads.erase` async spies that record calls.
- `storage.session.get/set` backed by an inspectable `data` object.
- `action.setBadgeText`, `setBadgeBackgroundColor`, and `setTitle` async spies that record calls.
- Fake event helper with `addListener`, `removeListener`, and async `emit(...args)`.

`removeFile` rejects when `options.removeFileError` is set. Otherwise it resolves.

- [ ] **Step 2: Write the failing download-lifecycle tests**

Create `tests/service.test.js`. Use a PDF item helper matching Task 1. Tests:

- `tracks a PDF by MIME and by extension`: create ids 1 and 2 as PDFs, id 3 as text; after `flush()`, state has only `1` and `2`.
- `ignores a PDF with no tab`: id 4, `tabId: -1`; state stays empty.
- `updates the badge when tracking`: after a PDF, `setBadgeText` last call has `{ text: '1' }` and background color is `#B3261E`.
- `marks complete and stores the final filename`: emit `onChanged({ id: 1, state: { current: 'complete' }, filename: { current: '/tmp/final.pdf' } })`; entry is completed with the final filename; no deletion calls because the tab is open.
- `removes interrupted downloads`: emit `onChanged({ id: 1, state: { current: 'interrupted' } })`; entry disappears and `removeFile` was not called.
- `removes entries when history is erased`: emit `onErased(1)`; entry disappears.
- `restores state and badge after a service-worker restart`: seed session storage, create a new service, `start()`, `flush()`, expect the existing entry and badge `1`.
- `caps the badge at 99+`: seed 100 tracked entries; badge text is `99+`.
- `ignores malformed messages`: emit unknown `{ type: 'NOPE' }`; handler returns `false` and no state changes.

- [ ] **Step 3: Run the service tests to verify they fail**

Run: `npm test -- tests/service.test.js`
Expected: FAIL because `lib/service.js` does not exist.

- [ ] **Step 4: Implement the service and background entry point**

`lib/service.js` must export `createService`. Internally:

- Load state once from `chrome.storage.session` with `normalizeState`; cache the promise.
- Serialize every event through one promise queue.
- Persist plus `syncBadge` after every mutation.
- `syncBadge` sets background color `#B3261E`, text `''` or the count capped at `99+`, and a title like `3 temporary PDFs — click to keep`.
- `start()` registers listeners synchronously and enqueues an initial badge refresh.
- `stop()` removes listeners.
- `flush()` awaits the queue and rethrows the first queue error.
- `getState()` awaits the queue, then returns current state.

`downloads.onCreated`: enqueue `trackDownload` with the current `now()`.

`downloads.onChanged`:

- `state.current === 'complete'` → `markComplete` with `filename.current`.
- `state.current === 'interrupted'` → `removeDownload`.
- filename-only change → `updateFilename`.

`downloads.onErased` → `removeDownload`.

`background.js`:

```js
import { createService } from './lib/service.js';

const service = createService(chrome);
service.start();
```

- [ ] **Step 5: Run the service tests to verify they pass**

Run: `npm test -- tests/service.test.js`
Expected: all service tests pass.

- [ ] **Step 6: Commit**

```bash
git add lib/service.js background.js tests/helpers/fake-chrome.js tests/service.test.js
git commit -m "feat: track PDF downloads in background service"
```

---

### Task 3: Tab Close, Deletion, and Keep

**Files:**
- Modify: `lib/service.js`
- Test: `tests/service.test.js`
- Modify: `tests/helpers/fake-chrome.js` only if a spy is missing.

**Interfaces:**
- Consumes: Task 1 state functions and Task 2 `createService`.
- Produces:
  - `tabs.onRemoved` handler that marks entries and deletes ready files.
  - `runtime.onMessage` support for `{ type: 'GET_STATE' }` and `{ type: 'KEEP_DOWNLOAD', downloadId }`.
  - `isMissingFileError(error: unknown): boolean`.

- [ ] **Step 1: Write the failing tab-close and keep tests**

Add these tests to `tests/service.test.js`:

- `deletes a completed PDF when its tab closes`: track id 1 in tab 7, complete it, emit tab removal, expect `removeFile` called with `1`, `erase` called with `{ id: 1 }`, and state empty.
- `waits for an in-progress download before deleting`: track id 2, close tab 7, assert no removal and `deleteWhenComplete: true`; then complete it and expect both deletion calls.
- `keeps a PDF when the user asks`: track id 3, emit `KEEP_DOWNLOAD` on the message event, expect state empty and no removal.
- `keeps one PDF from a closed tab before completion`: track id 4, close its tab, send `KEEP_DOWNLOAD`, then complete it; expect no removal.
- `deletes all PDFs from one tab and none from another`: ids 5 and 6 in tab 7, id 7 in tab 8; close tab 7; removal calls are `[5, 6]` and id 7 remains.
- `ignores tab closure with no tracked PDFs`: emit tab removal for tab 99; no deletion calls, state unchanged.
- `does not delete a file that is still unmarked`: complete id 8 in tab 7 without closing the tab; no removal.
- `treats a missing file as already deleted`: complete and close id 9 with `removeFile` rejecting `Error('File not found')`; expect `erase` called and state empty.
- `retains tracking on other removal errors`: `removeFile` rejects `Error('Access denied')`; state keeps the entry and `erase` is not called.
- `GET_STATE returns current state`: send the message and assert the response is `{ ok: true, state }`.
- `KEEP_DOWNLOAD rejects an invalid id`: send `downloadId: 'nope'`; response is `{ ok: false, error: 'Invalid download id' }`.

- [ ] **Step 2: Run the new tests to verify they fail**

Run: `npm test -- tests/service.test.js`
Expected: FAIL on tab-close, keep, and message tests.

- [ ] **Step 3: Implement deletion and message handling**

Add a helper that runs inside the same serialized queue as state changes:

```js
async function deleteAndPersist(state, downloadId) {
  try {
    await chromeApi.downloads.removeFile(downloadId);
  } catch (error) {
    if (!isMissingFileError(error)) {
      logger.error('Ephemeral PDF: could not remove file', downloadId, error);
      return state;
    }
  }

  await chromeApi.downloads.erase({ id: downloadId });
  const next = removeDownload(state, downloadId);
  await persist(next);
  return next;
}
```

`isMissingFileError` matches case-insensitive `not found`, `no such file`, or `does not exist`.

`tabs.onRemoved`: enqueue a task that loads state, calls `markTabClosed`, persists, then deletes each id from `getReadyDeletions` sequentially. Re-check readiness after each deletion.

Completion path: after `markComplete` persists, delete immediately if that entry has `deleteWhenComplete`.

`runtime.onMessage`:

- Register synchronously.
- Return `true` only for handled async messages.
- `GET_STATE` flushes and responds `{ ok: true, state }`.
- `KEEP_DOWNLOAD` validates `Number.isInteger(message.downloadId)`, enqueues `removeDownload`, and responds `{ ok: true, state }`.
- Invalid keep responds `{ ok: false, error: 'Invalid download id' }`.

- [ ] **Step 4: Run all tests**

Run: `npm test`
Expected: all state and service tests pass.

- [ ] **Step 5: Commit**

```bash
git add lib/service.js tests/helpers/fake-chrome.js tests/service.test.js
git commit -m "feat: delete PDFs on tab close and support keep"
```

---

### Task 4: Popup UI

**Files:**
- Create: `lib/popup-view.js`
- Create: `popup.html`
- Create: `popup.css`
- Create: `popup.js`
- Test: `tests/popup-view.test.js`

**Interfaces:**
- Consumes:
  - `getTrackedDownloads(state)` and `countTracked(state)` from `lib/state.js`.
  - `{ type: 'GET_STATE' }` and `{ type: 'KEEP_DOWNLOAD', downloadId }` service messages.
- Produces:
  - `displayFilename(filename: string): string` — last path segment, handling `/` and `\\`.
  - `buildPopupView(state: State): PopupView` with `{ count, items, emptyMessage }`.
  - `items[]`: `{ downloadId, filename, fullPath, statusLabel }`.

- [ ] **Step 1: Write the failing popup-view tests**

Create `tests/popup-view.test.js`:

- `shows the empty message`: empty state gives `count: 0`, `items: []`, and `emptyMessage: 'No temporary PDFs are currently active.'`
- `extracts the basename from macOS and Windows paths`: `displayFilename('/Users/a/Downloads/report.pdf') === 'report.pdf'` and `displayFilename('C:\\\\Users\\\\a\\\\report.pdf') === 'report.pdf'`.
- `falls back for an empty filename`: `displayFilename('') === 'Untitled PDF'`.
- `sorts newest first`: state with `createdAt` 100 then 200 gives ids in newest-first order.
- `labels download states`: in-progress gives `Downloading…`; complete gives `Will be deleted when its tab closes`; complete with `deleteWhenComplete` gives `Deleting…`.
- `labels a closed tab during download`: in-progress with `deleteWhenComplete` gives `Will be deleted when the download finishes`.
- `preserves the full path for a title attribute`: `fullPath` equals the stored filename.

- [ ] **Step 2: Run the popup-view tests to verify they fail**

Run: `npm test -- tests/popup-view.test.js`
Expected: FAIL because `lib/popup-view.js` does not exist.

- [ ] **Step 3: Implement the popup view model**

Create `lib/popup-view.js` with `displayFilename` and `buildPopupView`. Use the exact status strings above and the exact empty message.

- [ ] **Step 4: Run the popup-view tests to verify they pass**

Run: `npm test -- tests/popup-view.test.js`
Expected: all popup-view tests pass.

- [ ] **Step 5: Build the popup markup, styles, and controller**

`popup.html`:

- 360px-wide document with a header, count summary, `<ul id="pdf-list">`, empty-state paragraph, and a short footer explaining automatic deletion.
- Elements referenced by `popup.js`: `#summary`, `#pdf-list`, `#empty-state`, `#error`.
- Load `popup.js` as `type="module"`.

`popup.css`:

- System font stack, light and dark `prefers-color-scheme`, burgundy accent `#B3261E`, visible focus rings, 44px minimum button height.
- `.pdf-name` truncates with ellipsis; `.pdf-meta` is smaller secondary text.
- Buttons use the text `Keep` and have `aria-label` set in JS to `Keep <filename>`.

`popup.js`:

- On load, send `GET_STATE`; render the response.
- Add `chrome.storage.session.onChanged` listener; re-render when `ephemeralPdfState` changes.
- Render each item with a `<li>`, filename, status label, and Keep button.
- Keep button sends `KEEP_DOWNLOAD`; on success render the returned state. On failure show `Could not keep this PDF.` in `#error`.
- If no service response, show `Could not connect to Ephemeral PDF.` in `#error`.
- No inline scripts, no `innerHTML` with filenames; use `textContent`.

- [ ] **Step 6: Run all tests and syntax checks**

Run: `npm test`
Expected: all tests pass.

Run: `npm run check`
Expected: exit code 0.

- [ ] **Step 7: Commit**

```bash
git add lib/popup-view.js popup.html popup.css popup.js tests/popup-view.test.js
git commit -m "feat: add toolbar popup with keep action"
```

---

### Task 5: Manifest, Icons, Documentation, Verification

**Files:**
- Create: `manifest.json`
- Create: `icons/icon16.png`
- Create: `icons/icon32.png`
- Create: `icons/icon48.png`
- Create: `icons/icon128.png`
- Create: `tools/make-icons.py`
- Create: `README.md`
- Test: `tests/manifest.test.js`

**Interfaces:**
- Consumes: all files from Tasks 1–4.
- Produces: a loadable unpacked extension.

- [ ] **Step 1: Write the failing manifest test**

Create `tests/manifest.test.js`:

- Parse `manifest.json` as JSON.
- Assert `manifest_version === 3`, `name === 'Ephemeral PDF'`, and `minimum_chrome_version === '102'`.
- Assert permissions, sorted, equal `['downloads', 'storage', 'tabs']`.
- Assert `host_permissions` and `content_scripts` are absent.
- Assert `background.service_worker === 'background.js'` and `background.type === 'module'`.
- Assert `action.default_popup === 'popup.html'`.
- Assert every path in `background.service_worker`, `action.default_popup`, `action.default_icon`, and `icons` exists.
- Assert `package.json` has no `dependencies` or `devDependencies`.

- [ ] **Step 2: Run the manifest test to verify it fails**

Run: `npm test -- tests/manifest.test.js`
Expected: FAIL because `manifest.json` does not exist.

- [ ] **Step 3: Create the manifest**

```json
{
  "manifest_version": 3,
  "name": "Ephemeral PDF",
  "version": "1.0.0",
  "description": "Deletes downloaded PDFs when their tab closes unless you choose to keep them.",
  "minimum_chrome_version": "102",
  "permissions": ["downloads", "tabs", "storage"],
  "background": {
    "service_worker": "background.js",
    "type": "module"
  },
  "action": {
    "default_title": "Ephemeral PDF",
    "default_popup": "popup.html",
    "default_icon": {
      "16": "icons/icon16.png",
      "32": "icons/icon32.png",
      "48": "icons/icon48.png",
      "128": "icons/icon128.png"
    }
  },
  "icons": {
    "16": "icons/icon16.png",
    "32": "icons/icon32.png",
    "48": "icons/icon48.png",
    "128": "icons/icon128.png"
  }
}
```

- [ ] **Step 4: Create the icon generator and icons**

`tools/make-icons.py` uses Pillow to draw a rounded burgundy square (`#B3261E`), a cream PDF page with a folded corner, and a small white deletion slash. Write `icon16.png`, `icon32.png`, `icon48.png`, and `icon128.png` into `icons/`.

Run: `python3 tools/make-icons.py`
Expected: four PNG files exist and are non-empty.

- [ ] **Step 5: Write the README**

Include:

- What it does and the tab-close rule.
- Install steps: `chrome://extensions` → Developer mode → Load unpacked → select this folder.
- How Keep works.
- Limitations: Chrome does not expose the initiating tab, so attribution requires an unambiguous referrer match; session tracking resets on browser restart; native Chrome download history behavior may vary.
- Development: `npm test`, `npm run check`, `python3 tools/make-icons.py`.

- [ ] **Step 6: Run all automated checks**

Run: `npm test`
Expected: all tests pass.

Run: `npm run check`
Expected: exit code 0.

- [ ] **Step 7: Manual Chrome smoke test**

1. Open `chrome://extensions`, enable Developer mode, load this folder unpacked.
2. Confirm the extension loads without manifest or service-worker errors.
3. Download a PDF from a normal web page; confirm the badge shows `1`.
4. Open the popup; confirm the filename and Keep button appear.
5. Close the originating tab; confirm the file and download-history entry are gone.
6. Repeat with a second PDF, click Keep, close the tab, and confirm the file and history entry remain.
7. Start a large PDF download, close the tab while it is still in progress, and confirm deletion happens only after completion.
8. Download two PDFs from one tab, close it, and confirm both are deleted.

- [ ] **Step 8: Commit**

```bash
git add manifest.json icons tools/make-icons.py README.md tests/manifest.test.js
git commit -m "chore: add manifest, icons, docs, and packaging checks"
```

---

## Self-Review

- Spec coverage: tracking, completion, interruption, tab closure, keep, badge, popup, multiple PDFs, history erase, and browser-window closure via tab removal are all represented.
- Type consistency: state functions and service message shapes use numeric `downloadId`, string `tabId` keys, and the same `ephemeralPdfState` key across tasks.
- Review Focus: each of the five risky inputs has a named test in Task 2 or Task 3.
- No implementation detail is left as “handle edge cases”; each edge case names its expected behavior and owning test.

## Amendment 2026-12-08: Tab attribution

Verification with Chrome 158 showed that `downloads.DownloadItem` has no
`tabId` field, so the original "track only items with `tabId >= 0`" rule made
the extension track nothing. The approved fix, reflected in the design and
README, resolves the tab when the download is created by matching
`DownloadItem.referrer` against open tab `url`/`pendingUrl` values. Exactly one
match is required; missing, non-web, zero, or multiple matches are ignored. When
a cross-origin download exposes only an origin-only referrer, a single tab on
that origin is matched. This uses no new permissions and no content scripts.
`lib/tab-match.js` owns the matching rule, `lib/service.js` resolves the tab,
and `tests/tab-match.test.js` plus the service tests cover it.

## Amendment 2026-12-09: Viewer-tab trigger

Deletion is no longer tied only to the originating page tab once a downloaded
PDF is opened. Opening the file as a local `file://` tab records its viewer tab;
deletion waits until the last viewer tab closes. If the PDF is never opened,
the originating-tab rule above still applies. See
[2026-12-09-viewer-tab-deletion.md](2026-12-09-viewer-tab-deletion.md) and the
matching design for the approved behavior and tests.
