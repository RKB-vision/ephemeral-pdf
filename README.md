# Ephemeral Files

Downloaded PDFs and DOCX files are temporary. When you finish with one, its
file and download-history entry are deleted unless you click **Keep**.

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
    T -- DOCX --> F{Origin tab closed?}
    F -- no --> F
    F -- yes --> Z[Delete file + history]
    T -- PDF --> E{Opened in<br/>Chrome viewer?}
    E -- no --> F2{Origin tab closed?}
    F2 -- no --> F2
    F2 -- yes --> Z
    E -- yes --> G{Last viewer tab<br/>closed or left?}
    G -- no --> G
    G -- yes --> Z
```

## Use

1. Download a PDF or DOCX — the badge shows the count.
2. Click the icon to see pending files; **Keep** any you want to save.
3. PDFs opened in Chrome are deleted when the last viewer tab closes or leaves.
   DOCX files are deleted when their download tab closes.

## Install

`chrome://extensions` → **Developer mode** → **Load unpacked** → this folder.

## Limits

- Chrome reports no initiating tab, so the extension matches the download
  referrer to exactly one open tab. Missing or ambiguous matches are ignored.
- DOCX uses the originating-tab rule because Chrome cannot display DOCX in a
  tab. Only `.docx` is handled, not `.doc`.
- Only local `file://` viewer tabs are detected, not other PDF apps.
- Tracking uses session storage, so it resets when Chrome exits.

## Develop

```bash
npm test       # tests
npm run check  # syntax checks
```
