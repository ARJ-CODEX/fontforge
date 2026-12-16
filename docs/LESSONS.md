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
