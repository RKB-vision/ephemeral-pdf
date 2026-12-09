# Ephemeral PDF

Downloaded PDFs are temporary. Finish reading one — by closing its Chrome PDF
viewer tab — and the extension deletes the file and its download-history entry,
unless you clicked **Keep**.

Manifest V3. Permissions: `downloads`, `tabs`, `storage` only. No content
scripts, no host permissions.

## Flow

```mermaid
flowchart TD
    A[PDF download starts] --> B{PDF with one<br/>matching tab?}
    B -- no --> X[Ignored]
    B -- yes --> C[Tracked, badge +1]
    C --> D{Keep clicked?}
    D -- yes --> K[Untracked, file stays]
    D -- no --> E{Opened in<br/>Chrome?}
    E -- no --> F{Origin tab closed?}
    F -- no --> E
    F -- yes --> Z[Delete file + history]
    E -- yes --> G{Last viewer tab<br/>closed or navigated away?}
    G -- no --> G
    G -- yes --> Z
```

## Use

1. Download a PDF — the badge shows the count.
2. Click the icon to see pending files; **Keep** any you want to save.
3. Close the viewer tab, and the file is removed.

## Install

`chrome://extensions` → **Developer mode** → **Load unpacked** → this folder.

## Limits

- Chrome reports no initiating tab, so the extension matches the download
  referrer to exactly one open tab. Missing or ambiguous matches are ignored.
- Only local `file://` viewer tabs are detected, not other PDF apps.
- Tracking uses session storage, so it resets when Chrome exits.

## Develop

```bash
npm test       # tests
npm run check  # syntax checks
```
