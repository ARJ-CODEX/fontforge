# FontForge 1.0.0 — Release Notes

Owner and author: A.R.J. FORGE brand. Official GitHub: https://github.com/ARJ-CODEX

## Packages

- `FontForge-1.0.0-linux-x86_64.AppImage`
- `FontForge-1.0.0-linux-amd64.deb`
- `SHA256SUMS.txt` — verify with `sha256sum -c SHA256SUMS.txt`

Packages are unsigned; the checksums are the integrity check. Native Linux packages only; there is no web or PWA release. The Debian package depends on fontconfig.

## What is included

- Installed-font library from `fc-list`: family, style, format, scope, file path, file size, counts, search, scope/format filters, sorting, paged rendering
- Live preview with custom text, size, weight, and italic, a size ladder, and full font details
- Validated user-font install into `~/.local/share/fonts` (magic bytes, size limits, safe names, overwrite confirmation, symbolic-link refusal, `fc-cache` refresh)
- Removal of user-installed fonts only, with exact file-name confirmation; system fonts are never removed
- Duplicate family/style detection, favorite families stored locally, text/JSON export
- In-app Guide and `GUIDE.md`, hamburger navigation with Back/Close, reduced-motion support
- Sandboxed renderer, context isolation, no Node integration, validated IPC, `execFile` argument arrays only, CSP `connect-src 'none'`, single-instance, fully offline
- Pro & Sponsor is a placeholder only: no checkout and no paid feature in this release

## Honest limits

- FontForge needs fontconfig; without `fc-list` it fails closed and disables install, remove, and export.
- Font collections (`.ttc`) and formats other than `.ttf`, `.otf`, and `.woff2` are not installed.
- Preview weight and italic use the closest face the system provides when a family lacks that face.
- Duplicate groups are reported, never auto-deleted; system packages are managed by the user.
- Packages are unsigned.
