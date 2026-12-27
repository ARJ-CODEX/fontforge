# FontForge User Guide

Owner and author: A.R.J. FORGE brand. Official GitHub: https://github.com/ARJ-CODEX

This guide is also available inside the app (hamburger menu → Guide).

## Install and start

AppImage: make the file executable (`chmod +x FontForge-<version>-linux-x86_64.AppImage`), then run it. Debian package: `sudo apt install ./FontForge-<version>-linux-amd64.deb`, then launch FontForge from the applications menu. Verify downloads with `sha256sum -c SHA256SUMS` using the checksum file published with the same official release, before installing. Packages are unsigned; the checksums are the integrity check. FontForge needs fontconfig (`fc-list`, `fc-query`, and `fc-cache`), which is present on standard Ubuntu desktops; the Debian package declares it as a dependency.

## Font Library

Every font reported by `fc-list`, with family, style, scope (user, system, or other), format, file size, and a live sample rendered in that font. Search by family, style, or file path; filter by scope and format; sort by family, scope, or file size. Counts at the top show total fonts, families, user fonts, duplicate groups, and favorites. The list renders in pages for smooth scrolling on systems with thousands of fonts; use **Show more fonts** to extend it. Select any font to open Preview & Details. Use **Refresh** to re-read the system font list; **Cancel** stops a slow refresh.

## Preview and details

Type your own preview text (up to 200 characters), set the size from 12 to 120 pixels, choose a weight from 100 to 900, and toggle italic. On variable fonts the weight and italic controls drive the variable weight and slant axes, and the axis sliders below stay in sync with them. The preview uses the locally installed font exactly as your other applications render it; if a family lacks the chosen weight or italic face, the system substitutes the closest face. A size ladder (14, 18, 24, 36, and 56 pixels) is shown below the large preview. Details show the full name, family, style, format, file path, file size, scope, duplicate status, and favorite status. **Close details** hides the details panel; **Back to library** and the top **Back** button return to the previous view.

## Install a font

Press **Install font…** and choose a `.ttf`, `.otf`, `.woff`, `.woff2`, `.ttc`, or `.otc` file. FontForge checks the file contents (magic bytes), not just the name, asks fontconfig (`fc-query`) to parse a real font family from the file, enforces a size limit of 128 bytes to 64 MiB, makes the file name safe, and copies the font into your user fonts directory (`$XDG_DATA_HOME/fonts` when `XDG_DATA_HOME` is set, otherwise `~/.local/share/fonts`) for your user account only. A corrupt file that merely carries a font header is refused and nothing is installed. No administrator rights are requested. If a file with the same name already exists, FontForge asks before replacing it; cancelling leaves the existing font untouched. Symbolic links are never installed or replaced, and a symlinked fonts directory is refused. Font collections (`.ttc` and `.otc`) install every face they contain. Arabic and Persian fonts install the same way, and Arabic/Persian preview text is shaped and shown right-to-left automatically. After copying, `fc-cache` refreshes the font cache; if `fc-cache` is missing, FontForge says so and the file remains in place.

## Remove a user font

Only font files inside your own directories (your user fonts directory — `$XDG_DATA_HOME/fonts` when `XDG_DATA_HOME` is set, otherwise `~/.local/share/fonts` — and `~/.fonts`) can be removed, from Preview & Details or the Duplicates view. System fonts have no remove action and are never deleted, and non-font files that happen to live in those directories are never removed. Removal requires typing the exact file name in the confirmation dialog, and symbolic links are refused. After removal the font cache for that directory is refreshed.

## Collections, comparison, and character map

Create named **Collections** of font families for projects in the Collections view (up to 50 collections, 500 families each, names up to 60 characters), and add a family from Preview & Details. **Compare** holds up to four fonts side by side with the same preview text. The **character map** in Preview & Details renders Latin, digits, punctuation, and Arabic/Persian characters in the selected font; select a character to copy it to the clipboard. Variable-font weight, width, and slant sliders apply to fonts that provide those axes and stay in sync with the weight and italic controls. **Export specimen (HTML)** writes a printable specimen of the installed fonts (the first 2,000 fonts when the library is larger). **Install multiple fonts…** installs up to 200 files in one batch with per-file progress and one font-cache refresh at the end, and never overwrites an existing file in batch mode; files beyond the 200-file limit are reported, not silently skipped. **License and metadata** in Preview & Details shows version, foundry, copyright, and license text reported by fontconfig. In Settings, **Back up library settings** and **Restore library settings** save and restore favorites, collections, and preview settings as a validated JSON file; fonts themselves are not changed.

## Duplicates

A duplicate group is the same family and style provided by more than one file; different styles of one family (for example Regular and Bold) are not duplicates. FontForge reports duplicate groups with their file paths and scopes (the first 200 groups, and the first 10 files of a long group, with the omitted counts shown), but deletes nothing automatically. Resolve a duplicate with **Remove this copy…** on a user-installed copy in this view (exact file-name confirmation still applies), or by managing system packages yourself.

## Favorites

Use the star button on any font to favorite its family (up to 500 favorite families). Favorites are stored on this device only, listed in the Favorites view with live samples, and survive restarts. Removing a favorite never removes a font.

## Export the font list

**Export list (text)** and **Export list (JSON)** write the full current font list, generated fresh from `fc-list`, to a file you choose. The JSON export also includes the summary counts and duplicate groups. On systems with more than 20,000 fonts the list is capped for safety and the export states the truncation and the true total.

## Settings and accessibility

Reduced motion, preview text, size, weight, favorites, and collections are saved on this device only. Navigation is via the hamburger menu, with a Back button for the previous view and a Close button in the menu. All controls are keyboard reachable with visible focus, type is sized for readability, and the system reduced-motion preference is respected.

## Data safety

FontForge runs only fixed fontconfig commands (`fc-list`, `fc-query`, `fc-cache`) with validated argument arrays and no shell. The renderer is sandboxed with context isolation, no Node integration, a narrow IPC bridge, and CSP `connect-src 'none'`, so the interface cannot reach the network. FontForge works fully offline, sends no telemetry, requests no administrator rights, and changes nothing outside your fonts directory and its own settings. On close, every child process is terminated; no zombie or orphaned processes remain. If `fc-list` is missing, FontForge fails closed: it shows an explanation and disables install, remove, and export instead of inventing data.

## Pro and sponsorship

Planned architecture only in this release: no checkout, no wallet address, and no paid feature is required. Official details will be published by A.R.J when available. Do not pay any third party claiming to sell FontForge Pro.

## Troubleshooting

- **Font list unavailable:** fontconfig is not installed; install it with your package manager and press Refresh.
- **A newly installed font does not appear in another application:** restart that application, or check the `fc-cache` warning FontForge showed.
- **Preview looks like a different font:** the family may lack the selected weight or italic face, so the system substituted the closest face.
- **Install refused for file contents:** the file is not really the format its name claims, is a font collection, or is outside the size limits.
- **Remove is missing:** the font is a system font; only user-installed fonts can be removed.
- **Install refused for a symbolic link:** choose the real font file, or remove the conflicting link manually if it is safe to do so.

## Contributors

Verified bug reporters may opt in to be credited by name and GitHub profile as development contributors. A.R.J remains the owner. No credit is added without verification and explicit consent.

## License

Proprietary A.R.J License. See the `LICENSE` file.

## Closing the app

Closing FontForge always asks first: choose Stay to keep using the app, or Exit to close it. If something could be lost or interrupted — for example a font install, removal, or cache refresh that is still running — the dialog says exactly what will happen before you decide. Stay is the safe default. Cleanup runs only after you confirm Exit, so no helper processes, timers, or half-finished operations are left behind. Moving between views inside the app stays immediate unless unsaved data or a running operation would be affected.
