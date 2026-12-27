// FontForge deep self bug-hunt regression tests by A.R.J (2026-12-25).
// Each test reproduces a verified bug found before the external review.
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

function realFont() {
  const candidates = [
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    '/usr/share/fonts/truetype/noto/NotoSansLycian-Regular.ttf',
  ];
  return candidates.find(p => fs.existsSync(p)) || null;
}

test('UTF-8 output split at every chunk boundary round-trips exactly', async () => {
  const sample = 'héllo—字体🎉'.repeat(20);
  const script = 'const b=Buffer.from(' + JSON.stringify(sample) + ');' +
    'let i=0;const t=setInterval(()=>{' +
    'process.stdout.write(b.subarray(i,i+1));' +
    'process.stderr.write(b.subarray(i,i+1));' +
    'i++;if(i>=b.length)clearInterval(t)},1)';
  const r = await engine.runProcess(process.execPath, ['-e', script],
    { timeoutMs: 15000 });
  assert.equal(r.out, sample, 'stdout multi-byte chars intact');
  assert.equal(r.err, sample, 'stderr multi-byte chars intact');
  assert.ok(!r.out.includes('�'));
  // Source pin: no per-chunk decode patterns remain in the runner.
  const src = read('engine.js');
  assert.match(src, /StringDecoder/);
  assert.doesNotMatch(src, /out \+= d;|d\.toString\(\)/);
});

test('PATH hijack: user-writable PATH entry never resolves fc-list', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ff-hijack-'));
  await fsp.writeFile(path.join(dir, 'fc-list'),
    '#!/bin/sh\necho HIJACKED\n', { mode: 0o755 });
  const old = process.env.PATH;
  process.env.PATH = dir + ':' + (old || '');
  try {
    const resolved = engine.resolveBin('fc-list');
    assert.ok(resolved && !resolved.startsWith(dir),
      'resolved outside hijack dir: ' + resolved);
  } finally { process.env.PATH = old; }
});

test('child env strips loader injection and pins fixed PATH', async () => {
  const clean = engine.sanitizeEnv({
    PATH: '/tmp/evil', LD_PRELOAD: '/tmp/evil.so', DYLD_INSERT_LIBRARIES: 'x',
    NODE_OPTIONS: '--require /tmp/evil.js', HOME: '/home/tester',
    XDG_CACHE_HOME: '/home/tester/.cache',
  });
  assert.equal(clean.LD_PRELOAD, undefined);
  assert.equal(clean.DYLD_INSERT_LIBRARIES, undefined);
  assert.equal(clean.NODE_OPTIONS, undefined);
  assert.ok(!clean.PATH.includes('/tmp'));
  assert.equal(clean.HOME, '/home/tester');
  const r = await engine.runCommand(process.execPath,
    ['-e', 'console.log(process.env.LD_PRELOAD || "none")'],
    { env: { ...process.env, LD_PRELOAD: '/tmp/evil.so' } });
  assert.equal(r.ok, true);
  assert.equal(r.stdout.trim(), 'none');
});

test('garbage with font magic is refused by fc-query validation', async (t) => {
  const fixture = realFont();
  if (!fixture || !engine.resolveBin('fc-query')) return t.skip('no real font/fc-query');
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'ff-garbage-'));
  const home = path.join(tmp, 'home'); const inc = path.join(tmp, 'in');
  await fsp.mkdir(home); await fsp.mkdir(inc);
  const env = { ...process.env, HOME: home,
    XDG_CACHE_HOME: path.join(home, '.cache') };
  const garbage = path.join(inc, 'Garbage.ttf');
  const buf = Buffer.alloc(4096, 7);
  buf[0] = 0; buf[1] = 1; buf[2] = 0; buf[3] = 0; // TrueType magic only
  await fsp.writeFile(garbage, buf);
  const r = await engine.installFont(garbage, { home, env, skipCache: true });
  assert.equal(r.ok, false, 'magic-only garbage must not install');
  assert.match(r.error, /fontconfig could not read/);
  assert.equal(fs.existsSync(
    path.join(home, '.local/share/fonts/Garbage.ttf')), false);
  // A real font still installs and reports its parsed family.
  const real = path.join(inc, 'Real.ttf');
  await fsp.copyFile(fixture, real);
  const ok = await engine.installFont(real, { home, env, skipCache: true });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.ok(ok.family, 'parsed family reported');
});

test('install confirmation is pinned to the reviewed source bytes', async (t) => {
  const fixture = realFont();
  if (!fixture || !engine.resolveBin('fc-query')) return t.skip('no real font/fc-query');
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'ff-pin-'));
  const home = path.join(tmp, 'home'); const inc = path.join(tmp, 'in');
  await fsp.mkdir(home); await fsp.mkdir(inc);
  const env = { ...process.env, HOME: home,
    XDG_CACHE_HOME: path.join(home, '.cache') };
  const src = path.join(inc, 'Pinned.ttf');
  await fsp.copyFile(fixture, src);
  const opts = { home, env, skipCache: true };
  assert.equal((await engine.installFont(src, opts)).ok, true);
  const dest = path.join(home, '.local/share/fonts/Pinned.ttf');
  const before = await fsp.readFile(dest);
  const needs = await engine.installFont(src, opts);
  assert.equal(needs.needsConfirm, true);
  assert.match(needs.sourceHash, /^[0-9a-f]{64}$/);
  // Source changes after confirmation was offered: refuse, keep dest.
  const changed = Buffer.from(before);
  changed[changed.length - 1] ^= 0xff;
  await fsp.writeFile(src, changed);
  const refused = await engine.installFont(src,
    { ...opts, confirmOverwrite: true, expectedSourceHash: needs.sourceHash });
  assert.equal(refused.ok, false);
  assert.match(refused.error, /changed since you confirmed/);
  assert.ok((await fsp.readFile(dest)).equals(before), 'dest untouched');
});

test('removal refuses non-font files; cache refresh targets changed dir', async () => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'ff-remove2-'));
  const home = path.join(tmp, 'home');
  const legacy = path.join(home, '.fonts');
  await fsp.mkdir(legacy, { recursive: true });
  const notes = path.join(legacy, 'important-notes.txt');
  await fsp.writeFile(notes, 'precious');
  const r1 = await engine.removeFont(notes,
    { home, confirmName: 'important-notes.txt', skipCache: true });
  assert.equal(r1.ok, false, 'non-font file in fonts dir is never deleted');
  assert.ok(fs.existsSync(notes));
  assert.equal(core.isRemovableFontFilename('A.ttf'), true);
  assert.equal(core.isRemovableFontFilename('A.ttc'), true);
  assert.equal(core.isRemovableFontFilename('A.pcf.gz'), true);
  assert.equal(core.isRemovableFontFilename('notes.txt'), false);
  assert.equal(core.isRemovableFontFilename('../A.ttf'), false);
  // Removing from ~/.fonts refreshes ~/.fonts, not only the primary dir.
  const font = path.join(legacy, 'Legacy.ttf');
  await fsp.writeFile(font, Buffer.alloc(512));
  const log = path.join(tmp, 'fc-cache-args.txt');
  const fakeCache = path.join(tmp, 'fc-cache');
  await fsp.writeFile(fakeCache,
    '#!/bin/sh\nprintf "%s\\n" "$@" > ' + log + '\n', { mode: 0o755 });
  const r2 = await engine.removeFont(font,
    { home, confirmName: 'Legacy.ttf', fcCacheBin: fakeCache });
  assert.equal(r2.ok, true, JSON.stringify(r2));
  const args = await fsp.readFile(log, 'utf8');
  assert.ok(args.includes(legacy), 'fc-cache scanned the changed dir: ' + args);
});

test('preview text and family apostrophes are preserved; no lone surrogates', () => {
  const s = core.validateSettings({ previewText: 'don\'t say "hi" \\o/' });
  assert.equal(s.previewText, 'don\'t say "hi" \\o/');
  const fonts = core.parseFcList(
    "/usr/share/fonts/x.ttf\tFoo's Bar\tRegular\tTrueType\tFoo's Bar", '/home/u');
  assert.equal(fonts[0].family, "Foo's Bar");
  const cleaned = core.cleanText('a'.repeat(119) + '🎉xyz', 120);
  assert.ok(!/[\ud800-\udbff]$/.test(cleaned), 'no trailing lone surrogate');
  assert.equal([...cleaned].length, 120);
});

test('export discloses truncation; duplicate file lists are capped honestly', () => {
  const meta = { exportedAt: 'x', truncated: true, totalFonts: 99999, favorites: [] };
  const text = core.buildExportText([], meta);
  assert.match(text, /Truncated: only the first 0 of 99,999/);
  const json = core.buildExportJson([], meta);
  assert.equal(json.truncated, true);
  assert.equal(json.totalFonts, 99999);
  const many = Array.from({ length: 150 }, (_, i) => ({
    family: 'Fam', style: 'Regular', file: '/usr/share/fonts/f' + i + '.ttf',
    scope: 'system',
  }));
  const groups = core.duplicateGroups(many);
  assert.equal(groups[0].count, 150);
  assert.equal(groups[0].files.length, 100);
  assert.equal(groups[0].filesOmitted, 50);
});

test('hostile fc-list path length is rejected, not propagated', () => {
  const huge = '/usr/share/fonts/' + 'a'.repeat(100000) +
    '.ttf\tFam\tRegular\tTrueType\tFam';
  assert.equal(core.parseFcList(huge, '/home/u').length, 0);
});

test('IPC sender guard, modal single-instance, busy guards are wired', () => {
  const main = read('main.js');
  assert.match(main, /Untrusted IPC sender/);
  assert.match(main, /event\.senderFrame !== win\.webContents\.mainFrame/);
  assert.match(main, /setPermissionRequestHandler/);
  assert.match(main, /will-attach-webview/);
  assert.match(main, /ff:install-cancel/);
  assert.match(read('preload.js'), /installCancel/);
  const app = read('app.js');
  assert.match(app, /if \(modalResolve\) return Promise\.resolve\(false\)/);
  assert.match(app, /Another font operation is still running/);
  assert.match(app, /document\.activeElement !== \$\('#previewText'\)/);
  assert.match(app, /e\.target !== row/);
  assert.match(app, /Favorites are full \(500 families\)/);
  const engineSrc = read('engine.js');
  assert.match(engineSrc, /child\.exitCode == null && !child\.__arjExited/);
});

test('repo hygiene: lockfile, gitignore, CI workflow, no public pending text', () => {
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.packages['node_modules/electron'].version, '35.7.5');
  const ignore = read('.gitignore');
  for (const entry of ['node_modules/', 'dist/', 'release/', '*.AppImage', '*.deb'])
    assert.ok(ignore.includes(entry), '.gitignore covers ' + entry);
  assert.match(read('.github/workflows/test.yml'), /npm ci --ignore-scripts/);
  for (const f of ['README.md', 'CHANGELOG.md', 'RELEASE_NOTES.md', 'GUIDE.md'])
    assert.doesNotMatch(read(f), /hardware testing is still pending|NOT TESTED/i, f);
});
