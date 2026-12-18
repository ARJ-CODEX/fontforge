# Changelog — FontForge

## 1.0.2 — December 18, 2026

- Scrollability audit fix (2026-12-18): the navigation drawer now scrolls internally (`overflow-y: auto`), so menu items below the window height are reachable at short window heights and larger font sizes. The confirmation modal now caps its height at 88vh and scrolls internally, so a tall dialog can no longer clip its buttons off-screen.
- Guide and version references updated. Native Linux AppImage and `.deb` rebuilt, unsigned, with SHA256SUMS. Real Ubuntu desktop hardware testing is still pending.

## 1.0.1 — December 17, 2026

- Similar-bug audit hardening: process-group runner with exit-settle and group kill, duplicate/reused job ids cannot overwrite or delete a running child's record, serialized install/remove, full SHA-256 read-back verification, /proc, /sys and /dev sources refused after realpath, and unique temporary files.
- Permanent-test audit: the font-list cap now reports truncation with the true total, and font file checks run in bounded batches.

- Back/close law: closing the window now asks Stay/Exit first (Stay is the default), with stronger wording naming anything unsaved or still running (a font install, removal, or cache refresh that is still running). Cleanup runs only after Exit is confirmed, leaving no zombie or orphaned processes.
- Internal navigation stays immediate unless unsaved data or a running operation would be affected.
- Guide updated in the app and in GUIDE.md. Native Linux AppImage and `.deb` rebuilt, unsigned, with SHA256SUMS.


Owner: A.R.J.

## 1.0.0 — 2026-12-16

- Initial release: font library with search, filters, sorting, and counts; live preview with custom text, size, weight, and italic; font details; validated user-font install and removal; duplicate detection; favorites; text/JSON export; in-app Guide; AppImage and Debian packages (unsigned, with SHA256SUMS.txt).
