# Rust Assessment — FontForge

Owner: A.R.J. Rule: Rust only where a measured benefit exists, with a safe fallback.

## Hot path assessed

Parsing `fc-list` TSV output into font records is the only repeated bulk-text work in FontForge. The other candidate paths are not hot: search/filter runs over already-parsed records in the renderer, magic-byte validation reads 16 bytes, and install/remove are single-file operations dominated by `fc-cache`.

## Measurement

`cargo build --release --manifest-path rust/Cargo.toml`, then `node tools/bench.mjs`. Identical input for both implementations, identical output required (the benchmark fails on any mismatch, including the shared 20,000-row safety cap). Rust timing includes process spawn and stdin transfer, because that is how a helper would actually be used. The build machine was under heavy shared load from parallel builds (load average above 8, peaking near 18), so absolute times are heavily pessimistic; the comparison and the cost breakdown are what matter.

Final run, after the JavaScript optimizations described below:

| Workload | JavaScript | Rust helper (incl. spawn) | Speedup |
|---|---|---|---|
| Real `fc-list` on the build machine (1,875 fonts) | 281.953 ms | 156.831 ms | 1.80x |
| Synthetic large desktop, 5,000 fonts | 551.110 ms | 196.577 ms | 2.80x |
| Synthetic extreme, 100,000 fonts (capped at 20,000 rows) | 1,554.449 ms | 814.824 ms | 1.91x |

Earlier runs of the same benchmark measured 2.17x–6.35x and 2.44x–6.89x in Rust's favour. The direction is consistent: for counting rows, distinct families, and a checksum, the Rust helper is faster even including spawn.

## Why the helper is not shipped

1. **The benchmark output is not the shipped output.** The helper returns three numbers. The app needs 1,875 full records (file, family, style, format, full name, scope) in JavaScript. A shipped helper would have to serialize every record as JSON and the main process would have to parse it back, adding transfer and parsing cost the benchmark does not measure. The measured speedup therefore overstates the end-to-end benefit.
2. **Parsing is not the dominant cost of a refresh.** Under the same load, a full `listFonts` refresh took about 900–2,273 ms, of which parsing was only part; the rest is spawning `fc-list` itself and `lstat`-ing every font file for sizes and symlink flags. A Rust parser removes none of that. Refresh is also user-triggered, not per-frame, so the remaining parse cost is not on any animation path.
3. **JavaScript optimization closed much of the gap first.** Profiling showed `classifyScope` (full `path.resolve`/`path.relative` per font per directory) dominated the parse. Replacing it with cached directory lists and separator-boundary prefix checks, caching one `Intl.Collator('en-US')` instead of passing a locale to every comparison, adding a `cleanText` fast path, and avoiding a regex in `extensionOf` cut the component costs several-fold before the final benchmark above. Security-critical containment for install/remove still uses full path resolution (`isPathInside`).

Shipping a native binary would also add AppImage/deb packaging surface (asar unpacking, architecture matching, execute permissions) for a saving that is small next to `fc-list` plus file stats and unproven end-to-end.

## Decision

Defer Rust; do not ship a helper. The JavaScript parser in `core.js` is the shipped path, with the row cap, output caps, and timeouts as its safety bounds. The benchmark source is kept in `rust/` so the decision can be re-measured. Revisit if a future feature needs sustained bulk font-file parsing (for example reading name tables from thousands of font files), where a long-lived Rust process returning full records could be benchmarked end-to-end against the real workload.
