# FontForge

FORGE brand. Owner and author: A.R.J. Official GitHub: https://github.com/ARJ-CODEX — repository: https://github.com/ARJ-CODEX/fontforge

FORGE brand. Owner and author: A.R.J. Official GitHub: https://github.com/ARJ-CODEX

FontForge is a native Linux font manager by A.R.J, published under the FORGE brand.

It lists every installed font reported by fontconfig (`fc-list`) with family, style, format, scope (user, system, or other), file path, and file size; renders live previews with your own text, size, weight, and italic using the locally installed fonts; installs validated user fonts into `~/.local/share/fonts`; removes user-installed fonts only; detects duplicate family and style groups; stores favorite families locally; and exports the font list as text or JSON.

## Install

Downloadable native packages only (no web/PWA release):

- **AppImage:** make executable (`chmod +x FontForge-*.AppImage`) and run it.
- **Debian package:** `sudo apt install ./FontForge-*.deb`

Verify downloads against `SHA256SUMS.txt` in the release folder: `sha256sum -c SHA256SUMS.txt`. Packages are unsigned; the checksums are the integrity check. FontForge needs fontconfig (`fc-list` and `fc-cache`), present on standard Ubuntu desktops; the Debian package declares it as a dependency.

## Features

- Font Library: search by family, style, or file; filter by scope and format; sort by family, scope, or file size; counts for fonts, families, user fonts, duplicates, and favorites; paged rendering for systems with thousands of fonts
- Live preview in each font, plus a Preview & Details view with custom text (200 characters), size (12–120 px), weight (100–900), italic, a size ladder, and full font details
- Install user fonts (`.ttf`, `.otf`, `.woff2`) with magic-byte validation, size limits (128 bytes to 64 MiB), safe file names, no overwrite without confirmation, symbolic-link refusal, and `fc-cache` refresh
- Remove user-installed fonts only (`~/.local/share/fonts`, `~/.fonts`), with exact file-name confirmation; system fonts are never removed
- Duplicate detection: same family and style from multiple files, reported with paths and scopes
- Favorite families stored on this device only
- Export the full font list as text or JSON, generated fresh from `fc-list`
- Hamburger navigation with Back and Close, keyboard access, visible focus, reduced-motion support, readable type
- Fully offline, no telemetry, no administrator rights, no orphaned timers or helper processes on close
- Fails closed if `fc-list` is missing: an explanation is shown and install, remove, and export are disabled

## How it works

FontForge runs only fixed fontconfig commands (`fc-list`, `fc-cache`) with validated argument arrays and no shell. Font files are validated by content, not by name. The renderer is sandboxed with context isolation, no Node integration, a narrow IPC bridge, and `connect-src 'none'`, so the interface cannot reach the network.

## Documentation

See `GUIDE.md` for the full user guide (also available inside the app), `docs/RUST_ASSESSMENT.md` for the measured Rust decision, `docs/LESSONS.md` for engineering lessons, and `RELEASE_NOTES.md` for release details.

## Pro and sponsorship

Planned architecture only in this release: no checkout, no wallet address, and no paid feature is required. Official details will be published by A.R.J when available.

## Contributors

Verified bug reporters may opt in to be credited by name and GitHub profile as development contributors. A.R.J remains the owner. No credit is added without verification and explicit consent.

## License

Proprietary A.R.J License. See `LICENSE`.

## Download

FontForge 1.0.1 for Linux x86-64 (AppImage and `.deb`, unsigned) is published by
A.R.J at https://github.com/ARJ-CODEX/fontforge/releases — download the
`FontForge-1.0.1-linux-x86_64.AppImage` or `FontForge-1.0.1-linux-amd64.deb` asset
and verify it against the release `SHA256SUMS` file before running.

## Closing the app

Closing the FontForge window always asks first: choose **Stay** to keep using
the app, or **Exit** to close it. Stay is the safe default. If unsaved data
or a running operation could be affected, the dialog says exactly what will
happen before you decide, and cleanup runs only after you confirm Exit, so
no helper processes or timers are left behind.
