# Ephemeral PDF — Design

## Intent

Downloaded PDFs are often meant to be read once. Ephemeral PDF makes that
temporary by default: when the tab that started a PDF download closes, the
downloaded file and its Chrome download-history entry are removed. The user can
explicitly keep any tracked PDF from the toolbar popup.

## Goals

- Track PDF downloads started by a tab.
- Delete tracked files automatically when their originating tab closes.
- Let the user keep tracked files from a toolbar popup.
- Keep the user aware of pending deletions through a badge count.
- Handle downloads still in progress when the tab closes.
- Handle multiple PDFs from one tab.
- Avoid injecting scripts into Chrome's PDF viewer.

## Non-goals

- Managing non-PDF downloads.
- Reading or modifying PDF contents.
- Cloud sync or cross-browser support.
- An options page or allowlist of sites.
- Tracking downloads whose initiating tab cannot be identified unambiguously.

## Anti-goals

- Deleting a file the user has already chosen to keep.
- Deleting unrelated downloads because tab association was guessed.
- Leaving a file on disk after its tab closes without telling the user.
- Requiring broad host permissions.

## Constraints

- Manifest V3.
- Permissions limited to `downloads`, `tabs`, and `storage`.
- No content scripts and no host permissions; Chrome's built-in PDF viewer does
  not reliably support extension content scripts.
- State lives in `chrome.storage.session` so it survives service-worker
  restarts but not a full browser restart.
- Vanilla HTML, CSS, and JavaScript with no runtime dependencies.
- Minimum Chrome version: 102, the first version with `storage.session`.

## Approaches considered

### Chosen: background service worker plus toolbar popup

The service worker is the single owner of tracking state. It listens to
download and tab events, stores state in `chrome.storage.session`, updates the
badge, and deletes files. The popup requests state from the service worker and
sends a "keep" message. This works with the PDF viewer because it never touches
the viewed page.

### Rejected: content script or in-page banner

A banner in the PDF viewer would be the most visible place for a Keep action,
but Chrome's PDF viewer is a privileged internal page and content scripts are
not reliably injected into it. The workaround would be fragile.

### Rejected: notifications as the only Keep mechanism

`chrome.notifications` would add a permission and a notification for every PDF,
which is noisier than a badge and popup. It also does not improve the core
tracking or deletion behavior.

## Design

### Data model

One session-storage key, `ephemeralPdfState`, holds:

```js
{
  pdfs: {
    [downloadId]: {
      downloadId: number,
      tabId: number,
      filename: string,
      mime: string,
      completed: boolean,
      deleteWhenComplete: boolean,
      createdAt: number
    }
  }
}
```

The tab-to-download association is derived by filtering `pdfs` on `tabId`.
`tabId` is resolved when the download starts, because Chrome's downloads API
does not report the initiating tab (see below). Downloads are keyed by
`downloadId` so duplicate downloads and multiple PDFs per tab are represented
naturally.

### Download tracking

`downloads.onCreated` tracks an item when:

- the MIME type is `application/pdf` (parameters ignored), or the filename
  ends in `.pdf` (case-insensitive), and
- the download can be attributed to exactly one open tab.

Chrome's `downloads.DownloadItem` does not expose the initiating tab, and the
permission set does not allow host permissions or content scripts that could
recover it. The extension therefore uses `DownloadItem.referrer`: after
normalizing away URL fragments, the download belongs to the single open tab
whose `url` or `pendingUrl` equals that referrer. Cross-origin downloads are
usually trimmed to an origin-only referrer; in that case a single tab on that
origin is matched. A missing referrer, a non-http(s) referrer, no matching tab,
or more than one matching tab (including several tabs on an origin-only
referrer) means the download is ignored. Guessing from the active tab could
delete an unrelated file.

`downloads.onChanged` applies these transitions:

- `state.current === "complete"`: record the final filename, mark the entry
  complete, and delete it if its tab has already closed.
- `state.current === "interrupted"`: remove the entry. This covers user
  cancellation and failed downloads.
- A filename-only change updates the displayed filename.

`downloads.onErased` also removes the entry, so manually clearing download
history does not leave stale tracking records.

### Tab closure and deletion

`tabs.onRemoved` marks every tracked PDF from that tab as
`deleteWhenComplete = true`.

- Completed PDFs are deleted immediately.
- In-progress PDFs remain tracked and are deleted when their `complete` event
  arrives.
- If the download is cancelled first, the interrupted transition removes the
  entry and no deletion is attempted.

Deletion calls `downloads.removeFile(downloadId)` and then
`downloads.erase({ id: downloadId })`. If `removeFile` reports that the file is
already gone, the history entry is still erased. Other deletion errors are
logged and the entry is retained so the failure is visible rather than silently
forgotten.

Closing a browser window closes its tabs, so the same tab-removal path applies.

### Keep mechanism

The toolbar popup displays all tracked PDFs, newest first, with filename,
download state, and a **Keep** button. Clicking Keep sends a message to the
service worker, which removes the entry from session state and updates the
badge. The file remains on disk.

The popup also listens for session-storage changes and re-renders, so a download
that completes while the popup is open updates in place. With no tracked PDFs,
the popup says: "No temporary PDFs are currently active."

Keep is only meaningful before automatic deletion starts. Once a file is
deleted, it cannot be recovered by this extension.

### Badge

The badge shows the number of tracked PDFs, capped at `99+`, with a red
background. It clears when no PDFs are tracked. The action tooltip also reflects
the count.

### Service-worker lifecycle

All state mutations are serialized through one promise queue. The service worker
loads state from `chrome.storage.session` on first use, so a restart does not
lose tracking. Event listeners are registered synchronously during startup.

The popup is a thin UI. It never writes storage directly; messages to the
service worker keep one writer for state and badge updates.

## User experience

1. User opens a PDF from a page or downloads one.
2. A red badge appears with the number of temporary PDFs.
3. User can click the toolbar icon to see the filename and choose **Keep**.
4. User closes the originating tab.
5. If kept, the PDF stays. Otherwise it is deleted from disk and Chrome's
   download history.

## Edge cases

- **Cancelled or failed download:** remove tracking; nothing to delete.
- **Tab closed mid-download:** mark for deletion, wait for `complete`, then
  delete.
- **Several PDFs in one tab:** all are tracked and deleted together.
- **Download with no unambiguous tab:** ignored (missing or non-web referrer,
  no URL match, or several tabs matching the referrer).
- **Manual history erase:** tracking entry is removed.
- **File already moved or missing:** clear the history entry and log the
  missing file.
- **Non-PDF download:** ignored.
- **Browser restart:** session state is cleared by Chrome. Deletion is attempted
  while the browser is still running and tabs close.

## What is left to the implementation

- Exact visual styling of the popup and icon artwork.
- Whether the popup shows a short explanatory footer in addition to the list.
- The precise error-message matching used to distinguish a missing file from
  other deletion failures.
