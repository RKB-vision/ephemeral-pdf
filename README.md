# Ephemeral PDF

A Manifest V3 Chrome extension that treats downloaded PDFs as temporary. When
the tab that started a PDF download closes, the extension deletes the file and
its Chrome download-history entry unless you choose to keep it.

The extension uses a toolbar popup instead of a content script because Chrome's
built-in PDF viewer cannot reliably host extension scripts.

## Behavior

- A PDF is tracked when Chrome reports `application/pdf` or a filename ending in
  `.pdf`, and its referrer matches exactly one open tab.
- The toolbar badge shows how many temporary PDFs are pending.
- Closing the originating tab deletes completed PDFs immediately.
- Closing a tab while a PDF is still downloading waits for the download to
  finish, then deletes it.
- Cancelled and interrupted downloads are simply untracked.
- Multiple PDFs from one tab are handled together.
- Downloads whose tab cannot be identified unambiguously are left alone.
- Clicking **Keep** in the popup removes the PDF from tracking; the file and
  history entry remain.
- Deletion calls `chrome.downloads.removeFile()` first, then
  `chrome.downloads.erase()`.

## Install

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked**.
4. Select this project folder.

The extension requests only `downloads`, `tabs`, and `storage`. It has no host
permissions and no content scripts.

## Using Keep

When a PDF is tracked, the badge shows a count. Click the extension icon to see
the pending PDFs, then click **Keep** next to any file that should remain. The
popup also updates while open as downloads finish or tracking changes.

## Limitations

- Chrome's downloads API does not report the initiating tab. The extension
  matches the download's `referrer` against the URLs of open tabs and requires
  exactly one match. When a cross-origin download exposes only an origin
  referrer, a single tab on that origin is used; several tabs on the origin are
  ambiguous. Downloads with no referrer, a non-`http(s)` referrer, no matching
  tab, or several matching tabs are intentionally ignored.
- Tracking uses `chrome.storage.session`, so it survives service-worker restarts
  but resets when Chrome exits. Deletion is attempted as tabs close while Chrome
  is running.
- If a file was moved or deleted outside Chrome, the extension treats it as
  already gone and clears the download-history entry.
- Chrome controls the final download path and history behavior; files that
  Chrome itself refuses to remove remain tracked and logged.

## Development

No build step or runtime dependencies are required.

```bash
npm test          # Node's built-in test runner
npm run check     # Syntax checks for the service worker and popup
python3 tools/make-icons.py  # Regenerate extension icons
```

The service worker is `background.js`, the popup is `popup.html`, and the
tracking model lives in `lib/state.js`.
