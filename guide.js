'use strict';
/* FontForge in-app guide by A.R.J. Mirrors GUIDE.md. */
window.FONTFORGE_GUIDE = [
  ['Install and start',
   'AppImage: make the file executable (chmod +x FontForge-<version>-linux-x86_64.AppImage), then run it. ' +
   'Debian package: sudo apt install ./FontForge-<version>-linux-amd64.deb, then launch FontForge from the applications menu. ' +
   'Verify downloads with sha256sum -c SHA256SUMS using the checksum file from the same official release. Packages are unsigned; the checksums are the integrity check. ' +
   'FontForge needs fontconfig (fc-list, fc-query, and fc-cache), which is present on standard Ubuntu desktops.'],
  ['Font Library',
   'Every font reported by fc-list, with family, style, scope (user, system, or other), format, file size, ' +
   'and a live sample rendered in that font. Search by family, style, or file path; filter by scope and format; ' +
   'sort by family, scope, or file size. Counts at the top show total fonts, families, user fonts, duplicate ' +
   'groups, and favorites. The list renders in pages for smooth scrolling on systems with thousands of fonts; ' +
   'use Show more fonts to extend it. Select any font to open Preview & Details.'],
  ['Preview and details',
   'Type your own preview text (up to 200 characters), set the size from 12 to 120 pixels, choose a weight ' +
   'from 100 to 900, and toggle italic; on variable fonts these drive the variable weight and slant axes. The preview uses the locally installed font exactly as your other ' +
   'applications render it; if a family lacks the chosen weight or italic face, the system substitutes the ' +
   'closest face. A size ladder (14, 18, 24, 36, and 56 pixels) is shown below the large preview. Details show ' +
   'the full name, family, style, format, file path, file size, scope, duplicate status, and favorite status.'],
  ['Install a font',
   'Press Install font and choose a .ttf, .otf, .woff, .woff2, .ttc, or .otc file. FontForge checks the file contents (magic ' +
   'bytes), not just the name, asks fontconfig (fc-query) to parse a real font family from the file, enforces a size limit of 128 bytes to 64 MiB, makes the file name safe, and ' +
   'copies the font into your user fonts directory ($XDG_DATA_HOME/fonts when XDG_DATA_HOME is set, otherwise ~/.local/share/fonts) for your user account only. No administrator rights are requested. ' +
   'If a file with the same name already exists, FontForge asks before replacing it; cancelling leaves the ' +
   'existing font untouched. Symbolic links are never installed or replaced, and font collections (.ttc, .otc) install every face. Arabic and Persian fonts install the same way, with automatic right-to-left preview. After copying, fc-cache refreshes ' +
   'the font cache; if fc-cache is missing, FontForge says so and the file remains in place.'],
  ['Remove a user font',
   'Only font files inside your own directories (your user fonts directory — $XDG_DATA_HOME/fonts when set, otherwise ~/.local/share/fonts — and ~/.fonts) can be removed, from Preview & Details or the Duplicates view. System fonts ' +
   'have no remove action and are never deleted, and non-font files in those directories are never removed. Removal requires typing the exact file name in the confirmation ' +
   'dialog, and symbolic links are refused. After removal the font cache for that directory is refreshed.'],
  ['Duplicates',
   'A duplicate group is the same family and style provided by more than one file; different styles of one ' +
   'family are not duplicates. FontForge reports duplicate groups with their file paths and scopes (long groups show the first paths and how many more there are), but deletes ' +
   'nothing automatically. Resolve a duplicate by removing a user-installed copy, or by managing system ' +
   'packages yourself; the first 200 groups and first 10 files of a long group are shown with omitted counts.'],
  ['Collections, comparison, and character map',
   'Create named Collections of font families for projects (up to 50 collections, 500 families each) and add families from Preview & Details. ' +
   'Compare holds up to four fonts side by side. The character map renders Latin, digits, punctuation, and ' +
   'Arabic/Persian characters in the selected font; select a character to copy it to the clipboard. Variable-font weight, ' +
   'width, and slant sliders apply to fonts that provide those axes and stay in sync with the weight and italic controls. Export specimen (HTML) writes a printable ' +
   'specimen (first 2,000 fonts). Install multiple fonts installs up to 200 files in one batch with progress, without overwriting existing files. ' +
   'License and metadata shows version, foundry, copyright, and license text. Settings can back up and restore ' +
   'favorites, collections, and preview settings as a validated JSON file.'],
  ['Favorites',
   'Use the star button on any font to favorite its family (up to 500 families). Favorites are stored on this device only, listed ' +
   'in the Favorites view with live samples, and survive restarts. Removing a favorite never removes a font.'],
  ['Export the font list',
   'Export list (text) and Export list (JSON) write the full current font list, generated fresh from fc-list, ' +
   'to a file you choose. The JSON export also includes the summary counts and duplicate groups. On systems ' +
   'with more than 20,000 fonts the list is capped for safety and the export states the truncation and true total.'],
  ['Settings and accessibility',
   'Reduced motion, preview text, size, weight, favorites, and collections are saved on this device only. Navigation is via ' +
   'the hamburger menu, with a Back button for the previous view and a Close button in the menu. All controls are ' +
   'keyboard reachable with visible focus, type is sized for readability, and the system reduced-motion ' +
   'preference is respected.'],
  ['Data safety',
   'FontForge runs only fixed fontconfig commands (fc-list, fc-query, fc-cache) with validated argument arrays and no shell. ' +
   'The renderer is sandboxed with context isolation, no Node integration, a narrow IPC bridge, and connect-src ' +
   'none, so the interface cannot reach the network. FontForge works fully offline, sends no telemetry, requests ' +
   'no administrator rights, and changes nothing outside your fonts directory and its own settings. On close, ' +
   'every child process is terminated; no zombie or orphaned processes remain. If fc-list is missing, FontForge ' +
   'fails closed: it shows an explanation and disables install, remove, and export instead of inventing data.'],
  ['Pro and sponsorship',
   'Planned architecture only in this release: no checkout, no wallet address, and no paid feature is required. ' +
   'Official details will be published by A.R.J when available.'],
  ['Troubleshooting',
   'Font list unavailable: fontconfig is not installed; install it with your package manager and press Refresh. ' +
   'A newly installed font does not appear in another application: restart that application, or check the ' +
   'fc-cache warning FontForge showed. Preview looks like a different font: the family may lack the selected ' +
   'weight or italic face, so the system substituted the closest face. Install refused for file contents: the ' +
   'file is not really the format its name claims, is a font collection, or is outside the size limits. ' +
   'Remove is missing: the font is a system font; only user-installed fonts can be removed.'],
  ['Contributors',
   'Verified bug reporters may opt in to be credited by name and GitHub profile as development contributors. ' +
   'A.R.J remains the owner. No credit is added without verification and explicit consent.'],
  ['License',
   'Proprietary A.R.J License. See the LICENSE file in the repository.'],
  ['Closing the app',
   'Closing FontForge always asks first: choose Stay to keep using the app, or Exit to close it. If something could be lost or interrupted — for example a font install, removal, or cache refresh that is still running — the dialog says exactly what will happen before you decide. Stay is the safe default. Cleanup runs only after you confirm Exit, so no helper processes, timers, or half-finished operations are left behind. Moving between views inside the app stays immediate unless unsaved data or a running operation would be affected.'],
];
