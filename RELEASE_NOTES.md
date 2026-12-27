# FontForge 1.0.3 — Release Notes

Release date: December 27, 2026
Owner and author: A.R.J

Install formats expanded to TTF, OTF, WOFF, WOFF2, TTC, and OTC, each validated by magic bytes and fontconfig before copying. Arabic and Persian fonts install, display, and preview with shaped right-to-left text and automatic direction. Cancelling a font-list refresh keeps the previous list instead of showing a false unavailable state.

New in this release, included free: collections of font families, four-font side-by-side comparison, a character map with click-to-copy, variable-font weight/width/slant axes kept in sync with the weight and italic controls, a printable HTML specimen export, batch install of up to 200 files with per-file progress and one font-cache refresh at the end, duplicate cleanup for user-installed copies, license and metadata inspection, and library backup/restore of favorites, collections, and preview settings.

Assets: `FontForge-1.0.3-linux-x86_64.AppImage`, `FontForge-1.0.3-linux-amd64.deb`, and `SHA256SUMS`. Builds are **unsigned**; verify the checksums before running. Existing settings and user data are preserved.

---

# FontForge 1.0.2 — Release Notes

Release date: December 18, 2026
Owner and author: A.R.J

Scrollability audit fix: the navigation drawer now scrolls internally (`overflow-y: auto`), so menu items below the window height are reachable at short window heights and larger font sizes. The confirmation modal now caps its height at 88vh and scrolls internally, so a tall dialog can no longer clip its buttons off-screen. No other behaviour changed in this release.

Assets: `FontForge-1.0.2-linux-x86_64.AppImage`, `FontForge-1.0.2-linux-amd64.deb`, and `SHA256SUMS`. Builds are **unsigned**; verify the checksums before running. Existing settings and user data are preserved.

---

# FontForge 1.0.1 — Release Notes

Release date: December 17, 2026

Permanent-test audit: the font-list cap now reports truncation with the true total, and font file checks run in bounded batches.
Owner and author: A.R.J

Back/close law update: closing the window now asks Stay/Exit first (Stay is the default), with stronger wording naming anything unsaved or still running (a font install, removal, or cache refresh that is still running). Cleanup runs only after Exit is confirmed, so no zombie or orphaned processes are left behind. Internal navigation stays immediate unless unsaved data or a running operation would be affected.

Assets: `FontForge-1.0.1-linux-x86_64.AppImage`, `FontForge-1.0.1-linux-amd64.deb`, and `SHA256SUMS`. Builds are **unsigned**; verify the checksums before running. Existing settings and user data are preserved.

Similar-bug audit hardening: fontconfig commands run in their own process group and are group-killed on cancel/timeout/quit, a reused job id can no longer overwrite a running child's tracking record, install/remove are serialized, installed fonts are verified by full SHA-256 read-back, sources under /proc, /sys and /dev are refused, and settings saves use unique temporary files.

---

# FontForge 1.0.0 — Release Notes

Owner and author: A.R.J. FORGE brand. Official GitHub: https://github.com/ARJ-CODEX

## Packages

- `FontForge-1.0.0-linux-x86_64.AppImage`
- `FontForge-1.0.0-linux-amd64.deb`
- `SHA256SUMS` — verify with `sha256sum -c SHA256SUMS`

Packages are unsigned; the checksums are the integrity check. Native Linux packages only; there is no web or PWA release. The Debian package depends on fontconfig.

## What is included

- Installed-font library from `fc-list`: family, style, format, scope, file path, file size, counts, search, scope/format filters, sorting, paged rendering
- Live preview with custom text, size, weight, and italic, a size ladder, and full font details
- Validated user-font install into the user fonts directory (`$XDG_DATA_HOME/fonts` when set, otherwise `~/.local/share/fonts`) (magic bytes, size limits, safe names, overwrite confirmation, symbolic-link refusal, `fc-cache` refresh)
- Removal of user-installed fonts only, with exact file-name confirmation; system fonts are never removed
- Duplicate family/style detection, favorite families stored locally, text/JSON export
- In-app Guide and `GUIDE.md`, hamburger navigation with Back/Close, reduced-motion support
- Sandboxed renderer, context isolation, no Node integration, validated IPC, `execFile` argument arrays only, CSP `connect-src 'none'`, single-instance, fully offline
- Pro & Sponsor is a placeholder only: no checkout and no paid feature in this release

