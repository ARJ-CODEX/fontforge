// FontForge Rust vs JavaScript fc-list parsing benchmark by A.R.J.
// Workload: parsing fc-list TSV output into row count, distinct families,
// and a checksum. Identical input, identical output required (including
// the shared 20,000-row safety cap). Rust timing includes process spawn
// and stdin transfer, because that is how a helper would actually be used.
// Build first:  cargo build --release --manifest-path rust/Cargo.toml
// Run:          node tools/bench.mjs
import fs from 'node:fs';
import { spawnSync, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
const core = createRequire(import.meta.url)('../core.js');
const BIN = new URL('../rust/target/release/fontforge-fclist', import.meta.url).pathname;
if (!fs.existsSync(BIN)) {
  console.error('Rust helper not built. Run: cargo build --release --manifest-path rust/Cargo.toml');
  process.exit(2);
}
function jsParse(text) {
  const fonts = core.parseFcList(text, '/home/bench');
  return { rows: fonts.length,
    families: new Set(fonts.map(f => f.family.toLowerCase())).size,
    checksum: fonts.reduce((a, f) => a + [...f.family].length + [...f.style].length + [...f.file].length, 0) };
}
function rustParse(text) {
  const r = spawnSync(BIN, [], { input: text, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return JSON.parse(r.stdout.trim());
}
function synthetic(n) {
  const styles = ['Regular', 'Bold', 'Italic', 'Bold Italic', 'Light'];
  const lines = [];
  for (let i = 0; i < n; i++) {
    const fam = 'Family ' + (i % 400);
    lines.push(`/usr/share/fonts/fam${i % 400}/font-${i}.ttf\t${fam}\t${styles[i % 5]}\tTrueType\t${fam} ${styles[i % 5]}`);
  }
  return lines.join('\n') + '\n';
}
function bench(label, text, runs) {
  const jsOut = jsParse(text), rustOut = rustParse(text);
  const identical = JSON.stringify(jsOut) === JSON.stringify(rustOut);
  let t = performance.now();
  for (let i = 0; i < runs; i++) jsParse(text);
  const jsMs = (performance.now() - t) / runs;
  t = performance.now();
  for (let i = 0; i < runs; i++) rustParse(text);
  const rustMs = (performance.now() - t) / runs;
  const result = { label, lines: text.split('\n').length - 1, runs, identical,
    jsMsPerParse: +jsMs.toFixed(3), rustMsPerParseInclSpawn: +rustMs.toFixed(3),
    speedupInclSpawn: +(jsMs / rustMs).toFixed(2), output: jsOut };
  console.log(JSON.stringify(result, null, 2));
  return result;
}
let real = '';
try {
  real = execFileSync('fc-list',
    ['--format=%{file}\t%{family}\t%{style}\t%{fontformat}\t%{fullname}\n'],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
} catch {}
const results = [];
if (real) results.push(bench('real fc-list (this machine)', real, 100));
results.push(bench('synthetic large desktop (5000 fonts)', synthetic(5000), 100));
results.push(bench('synthetic extreme (100000 fonts, capped at 20000)', synthetic(100000), 20));
if (results.some(r => !r.identical)) { console.error('OUTPUT MISMATCH'); process.exit(1); }
console.log('All outputs identical between JavaScript and Rust.');
