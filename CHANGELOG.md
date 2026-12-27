# Changelog — FontForge

## 1.0.3 — December 27, 2026

- Cancelling a font-list refresh keeps the previous list and controls instead of showing a false unavailable state; refresh timeouts are reported separately from cancellation.
- Install formats expanded to TTF, OTF, WOFF, WOFF2, TTC, and OTC, each with magic-byte and fontconfig validation. Arabic and Persian fonts install and preview with automatic right-to-left direction and shaping.
- Collections, four-font comparison, character map, variable-font axes, HTML specimen export, batch install, duplicate cleanup for user copies, license/metadata inspection, and library backup/restore — all included free.
- Stale prebuilt packages removed from the source tree; download instructions now point to the official release assets and their checksum file.
- Weight and italic controls now drive the variable-font weight and slant axes (and stay in sync with the axis sliders), character-map copy uses the system clipboard reliably in the packaged app, batch install shows per-file progress with one font-cache refresh at the end, collection changes that fail to save are rolled back, and every limit (200-file batches, 50 collections, 500 families per collection and favorites, 2,000-font specimens) is stated where it applies.

- Install now targets `$XDG_DATA_HOME/fonts` when `XDG_DATA_HOME` is set, matching fontconfig, so installed fonts are visible to `fc-list` and other applications.
- Cleared preview text stays cleared; user fonts with a backslash in the file name can be removed; long multi-byte file names are capped to the filesystem name limit.
- Stale install temporary files are swept, abnormal fontconfig tool exits are reported accurately, and the simulation finds a system fixture font on any distribution.

## 1.0.2 — December 18, 2026

- Scrollability audit fix (2026-12-18): the navigation drawer now scrolls internally (`overflow-y: auto`), so menu items below the window height are reachable at short window heights and larger font sizes. The confirmation modal now caps its height at 88vh and scrolls internally, so a tall dialog can no longer clip its buttons off-screen.
- Guide and version references updated. Native Linux AppImage and `.deb` rebuilt, unsigned, with SHA256SUMS.

## 1.0.1 — December 17, 2026

- Similar-bug audit hardening: process-group runner with exit-settle and group kill, duplicate/reused job ids cannot overwrite or delete a running child's record, serialized install/remove, full SHA-256 read-back verification, /proc, /sys and /dev sources refused after realpath, and unique temporary files.
- Permanent-test audit: the font-list cap now reports truncation with the true total, and font file checks run in bounded batches.

- Back/close law: closing the window now asks Stay/Exit first (Stay is the default), with stronger wording naming anything unsaved or still running (a font install, removal, or cache refresh that is still running). Cleanup runs only after Exit is confirmed, leaving no zombie or orphaned processes.
- Internal navigation stays immediate unless unsaved data or a running operation would be affected.
- Guide updated in the app and in GUIDE.md. Native Linux AppImage and `.deb` rebuilt, unsigned, with SHA256SUMS.


Owner: A.R.J.

## 1.0.0 — 2026-12-16

- Initial release: font library with search, filters, sorting, and counts; live preview with custom text, size, weight, and italic; font details; validated user-font install and removal; duplicate detection; favorites; text/JSON export; in-app Guide; AppImage and Debian packages (unsigned, with SHA256SUMS).
