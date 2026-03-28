# Folder as ZIP (Obsidian Plugin)

Archive any folder from Obsidian into a ZIP and share it quickly on mobile.

## Features

- File Explorer context menu on folders: **Share folder as ZIP**.
- Ribbon icon (archive) for quick access.
- Command Palette command: **Archive folder as ZIP**.
- iOS/Android share sheet first (optional), with local download fallback.
- Excluded folder names setting (e.g. `.obsidian,.trash`).

## BRAT install (quick)

1. Install and enable the **BRAT** community plugin.
2. Open BRAT settings -> **Add Beta plugin**.
3. Paste this repository URL.
4. Enable **Folder as ZIP** in Community Plugins.

## Release assets required by BRAT

BRAT checks release assets and expects `manifest.json` to be attached to the GitHub release.

This repository now includes `.github/workflows/release-assets.yml`, which auto-uploads:

- `manifest.json`
- `main.js`
- `styles.css`
- `versions.json`
- `<plugin-id>-<tag>.zip` (plugin bundle)

To publish correctly:

1. Update `manifest.json` version.
2. Update `versions.json` with the same version.
3. Create and publish a GitHub release tag matching that version (for example, `0.1.1`).

## Notes

- ZIP writer uses "store" mode (no compression) for reliability without external dependencies.
