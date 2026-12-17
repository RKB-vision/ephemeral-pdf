# Ephemeral Files

Downloaded PDFs and DOCX files are temporary. DOCX files are deleted when
their download tab closes. PDFs are deleted only when their Chrome viewer tab
closes; **Keep** saves any file.

Manifest V3. Permissions: `downloads`, `tabs`, `storage` only. No content
scripts, no host permissions.

## Flow

```mermaid
flowchart TD
    A[PDF or DOCX download starts] --> B{Supported file with<br/>one matching tab?}
    B -- no --> X[Ignored]
    B -- yes --> C[Tracked, badge +1]
    C --> D{Keep clicked?}
    D -- yes --> K[Untracked, file stays]
    D -- no --> T{File type}
    T -- DOCX --> F{Download tab closed?}
    F -- no --> F
    F -- yes --> Z[Delete file + history]
    T -- PDF --> E{Viewer tab closed<br/>or left?}
    E -- no --> E
    E -- yes --> Z
```

## Use

1. Download a PDF or DOCX — the badge shows the count.
2. Click the icon to see pending files; **Keep** any you want to save.
3. Closing the last PDF viewer tab (or leaving it) deletes the PDF; an
   unopened PDF stays on disk. Closing a download tab deletes only DOCX files.

## Install

`chrome://extensions` → **Developer mode** → **Load unpacked** → this folder.

## Limits

- Chrome reports no initiating tab, so the extension matches the download
  referrer to exactly one open tab. Missing or ambiguous matches are ignored.
- DOCX uses the download-tab rule because Chrome cannot display DOCX in a
  tab. Only `.docx` is handled, not `.doc`.
- Only local `file://` viewer tabs are detected; PDFs opened elsewhere are
  not deleted automatically.
- Tracking uses session storage, so it resets when Chrome exits; untracked
  files stay on disk.

## Develop

```bash
npm test       # tests
npm run check  # syntax checks
```
