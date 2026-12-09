# Ephemeral PDF — Viewer-tab deletion design

## Intent

The user wants a downloaded PDF to stay until they finish reading it in Chrome.
Closing the PDF's viewer tab is the signal that they are done, not closing the
page that started the download.

## Goals

- Once a tracked PDF is opened locally in Chrome, move its deletion trigger to
  the viewer tab.
- Delete the file and its download-history entry only after the last viewer tab
  for that file closes.
- Keep the current behavior when a PDF is never opened: deleting when the
  originating tab closes.
- Keep **Keep** final: it removes tracking and never deletes.
- Preserve the in-progress rule: if the viewer closes before the download
  finishes, delete on completion.

## Non-goals

- Detecting the file opened in Preview or any other application.
- Tracking PDFs that are only viewed from a web URL and never downloaded.
- Adding permissions, host permissions, or content scripts.

## Constraints

- Manifest V3; permissions remain exactly `downloads`, `tabs`, `storage`.
- No content scripts and no injection into Chrome's PDF viewer.
- State stays in `chrome.storage.session` and keeps version 1.
- Chrome exposes a local PDF's `file://` URL to `tabs` with the current
  permissions; the viewer tab title is only a bare filename, so title matching
  is not dependable.

## Approaches considered

### Chosen: re-associate by the PDF's file URL

Watch `chrome.tabs.onUpdated`. When a tab URL is a `file:` URL whose path equals
a tracked download's absolute filename, record that tab as a viewer for that
download. Deletion waits until every recorded viewer tab has closed. This
matches the requested flow, needs no extra permission, and cannot confuse two
files with the same basename because it compares absolute paths.

### Rejected: match by tab title or filename only

A local PDF's tab title is the bare filename (for example `sample`), which is
ambiguous and could delete the wrong download. Wrong-file deletion is an
explicit anti-goal.

### Rejected: require "Allow access to file URLs"

The tab's `file://` URL is already visible with `tabs`; flipping an extension
setting would add a setup step without adding capability.

## Design

- Add `viewerTabIds: number[]` to each tracked entry (empty by default;
  normalized on load). Existing entries without the field normalize to `[]`.
- In the service, handle `tabs.onUpdated(tabId, changeInfo, tab)`:
  - take `changeInfo.url` if present, otherwise `tab.url`/`tab.pendingUrl`;
  - ignore anything that is not a `file:` URL;
  - compare its decoded path with each tracked entry's absolute filename;
  - for a match, add `tabId` to `viewerTabIds` (idempotent) and clear any
    `deleteWhenComplete` flag set before the viewer opened;
  - persist only when state actually changed.
- Change `markTabClosed(state, tabId)`:
  - entries with viewer tabs: remove `tabId` from `viewerTabIds`; mark for
    deletion only when the list becomes empty;
  - entries without viewer tabs: keep the existing originating-tab rule.
- Leave the deletion pipeline, badge, popup, Keep message, and storage key
  unchanged. The popup does not need to show viewer state.
- Multiple viewer tabs of one file are all recorded; closing one keeps the file
  until the last one closes.
- If the file is already deleted or kept, no viewer association is created
  because the entry no longer exists.

## Verification

- Pure state tests for viewer association, multiple viewers, and tab-close
  rules.
- Service integration tests with a fake `tabs.onUpdated` event and `file:` URLs,
  including original-tab close before/after opening and Keep.
- Live Chrome check: download a PDF, open it from Chrome, close the original
  page while the viewer stays open (file remains), close the viewer (file and
  history are removed).

## What is left to the implementation

- Update the implementation plan and README.
- Implement test-first on a feature branch, then review and merge.
