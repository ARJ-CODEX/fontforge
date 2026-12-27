# Lessons — FontForge

Owner: A.R.J. Mistakes found while building and testing, with their fixes, recorded so they are not repeated.

## 1. Scope classification dominated fc-list parsing

The first `classifyScope` called `path.resolve` and `path.relative` for every font against five directories, and rebuilt the user directory list on every call. Component profiling under load showed about 178 ms of a roughly 200 ms parse spent there. Fix: cache the user directory list per home, and classify with separator-boundary prefix checks (`file.startsWith(dir + '/')` semantics), which is safe for absolute, normalized `fc-list` paths. Security-critical containment for install and removal still uses full resolution in `isPathInside`, plus real-path checks in the engine. Lesson: profile components before reaching for a native helper; the hot spot was path algebra, not text parsing. See `docs/RUST_ASSESSMENT.md`.

## 2. Locale-aware sorting needs a cached collator

Sorting 1,875 fonts with `localeCompare(other, 'en-US')` constructs collation machinery per comparison. Fix: one module-level `Intl.Collator('en-US')` reused everywhere. Lesson: cache collators and formatters; never pass a locale string inside a sort comparator.

## 3. A counts-only benchmark overstates a native helper

The Rust helper beat JavaScript 1.8x–6.9x at returning row/family counts and a checksum, including spawn. But the app needs full records in JavaScript, so a shipped helper would pay JSON serialization and re-parsing that the benchmark never measured, and the dominant refresh costs (`fc-list` spawn, per-file `lstat`) would remain. Fix: document the numbers honestly and defer shipping, rather than claiming the benchmark speedup as an app speedup. Lesson: benchmark the exact output the app consumes, and break down where the whole operation's time actually goes.

## 4. fc-cache is slow and must not block correctness

In simulation, each install/remove `fc-cache -f` refresh took seconds under load (the 38-check simulation took about 40 seconds, mostly cache refreshes). The engine therefore treats cache refresh as a reported warning, not a failure: the font file operation stands, and the user is told if the cache could not be refreshed. Lesson: separate the file operation's success from the cache refresh's success, and say which one failed.

## 5. Duplicate detection needs family plus style, not family alone

Grouping by family alone flags every multi-style family (Regular, Bold, Italic) as a duplicate. Fix: group by normalized family and style, and require more than one distinct file. The simulation caught the real case: a user copy of a system font correctly forms one duplicate group with both scopes listed. Lesson: define duplicates by the identity users care about (same face from two files), and verify with a real installed copy, not only fixtures.

## 6. Exact-confirm removal and opaque install confirmation

Removal requires typing the exact file name, checked in both the renderer (button stays disabled) and the engine (main process re-validates scope, symlink status, and real-path containment). Overwrite confirmation keeps the source path in the main process behind a short-lived opaque id, so the renderer never supplies a path to overwrite from. Lesson: confirmations are re-validated where the destructive operation runs; the interface check is usability, not security.

## 7. Format-size expectations in tests

`formatBytes(2048)` returns `2 KiB`, not `2.0 KiB`, because `maximumFractionDigits: 1` drops a trailing zero. Two test expectations were wrong, not the code. Lesson: assert the exact en-US formatting the code produces, and check `Intl` behaviour instead of assuming fixed decimals.

## 8. Debian packaging staging does not fit in a small /tmp

The first deb build failed in fpm with `No space left on device` because this machine's `/tmp` is a 512 MiB tmpfs and fpm stages the roughly 275 MiB unpacked app there; a second attempt with `TMPDIR` redirected into the workspace then timed out during xz compression under heavy parallel build load. Fix: build with `TMPDIR` on the workspace filesystem and allow enough time for xz under load. Lesson: packaging failures can be environment limits, not app defects — read the fpm error before changing app code, and stage large builds on a large filesystem.

## Back/close law (2026-12-17, 1.0.1)

- Root window close previously exited silently. The main process now intercepts `close` (`preventDefault`), asks the renderer for unsaved/running state via `window.__arjCloseState()`, merges main-process state, and shows a native Stay/Exit dialog with Stay as default/cancel. At-risk state for FontForge: a font install, removal, or cache refresh that is still running.
- Cleanup (child processes, timers, auto-revert/restore where applicable) runs only after Exit is confirmed; a second close attempt while the dialog is open is ignored, and a renderer that does not answer within 1.5 s still gets the plain Stay/Exit prompt.
- Lesson: never let `before-quit` cleanup double as the exit prompt — by then the window is already gone and the user had no choice. Prompt first, clean up second.

## Similar-bug audit (2026-12-17, GameBoostForge patterns)

- **Spawn wrapper:** `execFile` fontconfig commands killed only the
  direct child; cancel was SIGTERM-only with no escalation. Fix:
  `runProcess` in `engine.js` — own process group, settle on `exit`
  after a pipe-drain grace, group SIGTERM→SIGKILL on cancel/timeout,
  bounded awaited quit cleanup; tools resolved through absolute PATH
  entries only.
- **Record overwrite:** a reused `jobId` overwrote the tracking entry of
  a running child, making it uncancellable; concurrent install/remove
  could interleave on the same destination, and the install temp name
  (`pid + Date.now()`) could collide. Fix: BUSY refusal on duplicate
  jobId, install/remove mutex, random temp names, unique settings temps.
- **CSP:** absent — no `style="..."` attributes; previews use CSSOM.
  Regression test locks this in.
- **Path guard:** remove already realpath-checked containment; install
  sources are now also refused under `/proc`, `/sys`, `/dev` after
  realpath. Traversal and symlinked-parent tests added.
- **Read-back sampling:** install verified copy size only. Fix: SHA-256
  of source and copy over all bytes before rename; removal verifies the
  file is actually gone.
- **Auto-restore timer:** not applicable (no auto-revert).

## Visual overflow audit (2026-12-17)

- `tools/ui-smoke.js` extended with the hostile-seed overflow audit:
  every view at 800x600, 1024x768, 1280x800, each also at 22px root font
  (plus the retained 420px document check, long-font preview and install
  modal at 800x600/22px); stub now seeds a long unbroken family/style/
  format, long paths/preview text and huge summary counts. Found: the
  library format-filter `<select>` sized to its longest option and
  overflowed the document by 320px at 420px. Fix: controls cap at
  `max-width:100%`/`min-width:0`, search input and card grid tracks use
  `min(...,100%)`. Lesson: a select's intrinsic width is hostile-data
  controlled unless capped. Re-audit: all 73 smoke checks pass.
- **Residual (re-audit):** a cancelled job settling after its `jobId` was
  reused deleted the new child's tracking record. Fix: settle deletes only
  when the recorded child is the settling child (identity check).

- **Permanent-test audit group D 2026-12-17:** claim + SHA-256 whole-copy
  read-back already existed; the 20,000-font cap was silent and `listFonts`
  ran unbounded concurrent `lstat` over every font. Fix:
  `parseFcListMeta` truncated/total surfaced in UI, lstat in batches of 64.
  Regression: `tests/permanent-audit.test.mjs`. Real fontconfig cache
  refresh on a real Ubuntu desktop remains untested (E4 pending).

## Deep self bug-hunt (2026-12-25, before external review)

- **UTF-8 chunk boundary:** `runProcess` accumulated pipe chunks with
  `out += d` / `d.toString()`, corrupting any multi-byte character split
  across chunks (family names, paths) into U+FFFD — the DiskForge blocker
  class. Fix: `StringDecoder` for stdout and stderr, flushed at settle,
  byte-counted caps. Regression: 1-byte-chunk round-trip test.
- **PATH hijack:** tool resolution trusted the first absolute PATH entry,
  so a user-writable `~/bin/fc-list` would execute instead of the system
  tool; child processes also inherited `LD_PRELOAD` and the polluted
  PATH. Fix: fixed trusted directory list only (root-owned,
  non-writable), loader/runtime injection variables stripped, fixed PATH
  pinned for children.
- **Magic bytes are not validation:** a file with a TrueType header and
  garbage tables installed "successfully" yet never appeared in
  `fc-list`. Fix: `fc-query` must parse a real family before copying;
  corrupt files are refused with nothing installed.
- **Removal scope:** any regular file inside a user fonts directory
  (notes, caches) could be deleted with exact-name confirmation. Fix:
  font-extension allowlist, identity/containment re-pinned immediately
  before unlink, and `fc-cache` refreshes the directory that changed
  (`~/.fonts` removals previously refreshed only the primary directory).
- **Confirmation drift:** the overwrite confirmation was not pinned to
  the reviewed source bytes, and a destination appearing after the check
  could be silently overwritten. Fix: SHA-256 source pin through the
  confirmation, pre-rename symlink/destination rechecks, fsync.
- **Silent truncation:** exports did not disclose the 20,000-font cap;
  duplicate groups carried unbounded file lists. Fix: truncation and
  true total in text/JSON exports and toast, capped disclosed lists.
- **Renderer:** double-opening a modal hung the first flow forever;
  preview text could not be cleared (snapped back to the default) and
  apostrophes were stripped from preview text and family names; a
  refresh requested during a refresh left a stale post-install list;
  the 501st favorite silently vanished with a wrong toast. Fix:
  single-instance modal with focus trap/return and backdrop cancel,
  busy guards, refresh queueing, focus preservation, honest caps.
- **Repo hygiene:** `package-lock.json` was missing (`npm ci` impossible)
  and `.gitignore` did not cover `release/` or package binaries; no CI
  workflow. All added; public docs no longer carry pending-testing text.
