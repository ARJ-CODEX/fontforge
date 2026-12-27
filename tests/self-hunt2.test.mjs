// FontForge second deep self bug-hunt regression tests by A.R.J
// (2026-12-26). Each test reproduces a verified bug found before the
// external review: validation/copy TOCTOU, destination-identity
// drift, untracked children orphaned on quit, unbounded reads, and
// large-list rendering costs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const core = require('../core.js');
const engine = require('../engine.js');
const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const sleep = ms => new Promise(r => setTimeout(r, ms));

function realFont() {
  const candidates = [
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    '/usr/share/fonts/truetype/noto/NotoSansLycian-Regular.ttf',
  ];
  return candidates.find(p => fs.existsSync(p)) || null;
}
async function fixtureHome() {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'ff-hunt2-'));
  const home = path.join(tmp, 'home');
  const inc = path.join(tmp, 'in');
  await fsp.mkdir(home); await fsp.mkdir(inc);
  const env = { ...process.env, HOME: home,
    XDG_CACHE_HOME: path.join(home, '.cache') };
  return { tmp, home, inc, env };
}

test('source swapped during fc-query validation is refused, not installed as garbage', async (t) => {
  const fixture = realFont();
  if (!fixture) return t.skip('no real font fixture');
  const { tmp, home, inc, env } = await fixtureHome();
  const src = path.join(inc, 'Race.ttf');
  await fsp.copyFile(fixture, src);
  const size = (await fsp.stat(src)).size;
  // Deterministic race: the validator itself replaces the source
  // with same-size garbage carrying only the TrueType magic. Before
  // the fix this installed ok=true reporting the validated family.
  const fakeQuery = path.join(tmp, 'fc-query');
  await fsp.writeFile(fakeQuery,
    '#!/bin/sh\n' +
    'python3 -c "import sys;open(sys.argv[1],\'wb\').write(' +
    'b\'\\x00\\x01\\x00\\x00\'+b\'G\'*(' + size + '-4))" "$3"\n' +
    'echo RaceFamily\n', { mode: 0o755 });
  const r = await engine.installFont(src,
    { home, env, skipCache: true, fcQueryBin: fakeQuery });
  assert.equal(r.ok, false, 'swapped source must not install');
  assert.match(r.error, /changed while it was being validated/);
  assert.equal(fs.existsSync(
    path.join(home, '.local/share/fonts/Race.ttf')), false,
    'nothing installed');
});

test('destination replaced after confirmation is not silently overwritten', async (t) => {
  const fixture = realFont();
  if (!fixture || !engine.resolveBin('fc-query'))
    return t.skip('no real font/fc-query');
  const { home, inc, env } = await fixtureHome();
  const src = path.join(inc, 'Swap.ttf');
  await fsp.copyFile(fixture, src);
  const opts = { home, env, skipCache: true };
  assert.equal((await engine.installFont(src, opts)).ok, true);
  const needs = await engine.installFont(src, opts);
  assert.equal(needs.needsConfirm, true);
  assert.ok(needs.destIdentity && needs.destIdentity.ino,
    'confirmation pins destination identity');
  const dest = path.join(home, '.local/share/fonts/Swap.ttf');
  const precious = Buffer.from('PRECIOUS-DIFFERENT-CONTENT'.repeat(100));
  await fsp.writeFile(dest, precious);
  const refused = await engine.installFont(src,
    { ...opts, confirmOverwrite: true,
      expectedSourceHash: needs.sourceHash,
      expectedDestIdentity: needs.destIdentity });
  assert.equal(refused.ok, false);
  assert.match(refused.error, /existing font changed since you confirmed/);
  assert.ok((await fsp.readFile(dest)).equals(precious),
    'replaced destination untouched');
  // Confirming against the current destination still works.
  const needs2 = await engine.installFont(src, opts);
  const ok = await engine.installFont(src,
    { ...opts, confirmOverwrite: true,
      expectedSourceHash: needs2.sourceHash,
      expectedDestIdentity: needs2.destIdentity });
  assert.equal(ok.ok, true, JSON.stringify(ok));
});

test('children without a jobId are tracked and killed on quit cleanup', async () => {
  // fc-query/fc-cache during install/remove run without a jobId;
  // before the fix activeChildren() was 0 and killAllChildren()
  // left them running as orphans after quit.
  const long = engine.runCommand(process.execPath,
    ['-e', 'setTimeout(()=>{},30000)'], { timeoutMs: 30000 });
  await sleep(300);
  assert.equal(engine.activeChildren(), 1, 'untracked-job child is tracked');
  await engine.killAllChildren();
  const done = await Promise.race([
    long, sleep(3000).then(() => null)]);
  assert.ok(done && done.ok === false, 'child settled after killAllChildren');
  assert.equal(engine.activeChildren(), 0);
  const main = read('main.js');
  assert.match(main, /await engine\.killAllChildren\(\)/,
    'close cleanup awaits the group kill');
});

test('bounded reads refuse devices, FIFOs and oversize files', async () => {
  await assert.rejects(engine.readFileCapped('/dev/zero', 1024),
    /not a regular file/);
  await assert.rejects(engine.hashFileCapped('/dev/zero', 1024));
  const { tmp } = await fixtureHome();
  const big = path.join(tmp, 'big.bin');
  await fsp.writeFile(big, Buffer.alloc(4096));
  await assert.rejects(engine.readFileCapped(big, 1024), /too large/);
  const ok = await engine.readFileCapped(big, 8192);
  assert.equal(ok.length, 4096);
  // Symlink source hashing is no-follow.
  const link = path.join(tmp, 'link.bin');
  await fsp.symlink(big, link);
  await assert.rejects(engine.hashFileCapped(link, 8192));
  const hashed = await engine.hashFileCapped(big, 8192);
  assert.match(hashed.hash, /^[0-9a-f]{64}$/);
  assert.equal(hashed.size, 4096);
});

test('hostile huge fields are cleaned in bounded time and space', () => {
  const huge = 'A'.repeat(5_000_000);
  const started = performance.now();
  assert.equal(core.cleanText(huge, 120).length, 120);
  assert.equal(core.cleanPreviewText(huge, 200).length, 200);
  const line = '/usr/share/fonts/x.ttf\t' + huge +
    '\tRegular\tTrueType\t' + huge;
  assert.equal(core.parseFcList(line, '/home/u').length, 0,
    'megabyte fc-list line skipped whole');
  const settings = core.validateSettings(
    { favorites: Array(200000).fill('Alpha') });
  assert.deepEqual(settings.favorites, ['Alpha']);
  assert.ok(performance.now() - started < 2000,
    'bounded cleaning stays fast');
  // Legitimate values are unchanged.
  assert.equal(core.cleanText("Foo's Bar", 120), "Foo's Bar");
});

test('unicode font file names install under a safe unicode name', async (t) => {
  const fixture = realFont();
  if (!fixture || !engine.resolveBin('fc-query'))
    return t.skip('no real font/fc-query');
  assert.equal(core.sanitizeFontFilename('字体.ttf'), '字体.ttf');
  assert.equal(core.sanitizeFontFilename('a\u202eb.ttf'), 'a-b.ttf',
    'bidi override never reaches the file name');
  const { home, inc, env } = await fixtureHome();
  const src = path.join(inc, '字体.ttf');
  await fsp.copyFile(fixture, src);
  const r = await engine.installFont(src, { home, env, skipCache: true });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.fileName, '字体.ttf');
  assert.ok(fs.existsSync(path.join(home, '.local/share/fonts/字体.ttf')));
});

test('large-list rendering is bounded and incremental', () => {
  const app = read('app.js');
  assert.match(app, /renderList\(from\)/, 'Show more appends one page');
  assert.match(app, /fonts\.slice\(appendFrom, state\.shown\)/);
  assert.match(app, /group\.files\.slice\(0, 10\)/,
    'duplicate files bounded per group');
  assert.match(app, /facesByFamily/, 'favorites use one-pass map');
  assert.match(app, /f\._hay =/, 'search haystack precomputed');
  assert.match(app, /slice\(0, 120\)\.toLowerCase\(\)/,
    'search query capped');
  assert.match(app, /lastFilterSignature/, 'input+change deduped');
  const css = read('style.css');
  assert.match(css, /content-visibility:auto/);
  assert.doesNotMatch(css, /backdrop-filter|blur\(/,
    'no backdrop blur jank source');
  assert.match(read('index.html'), /id="search"[^>]*maxlength="120"/);
});
