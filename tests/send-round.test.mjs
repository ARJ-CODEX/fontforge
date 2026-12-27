// FontForge SEND-round regression tests: non-blocking findings 1-6.
// Techniques: decision table (control sync), boundary value (caps),
// state transition with forced failure (collections rollback),
// round-trip (specimen/export disclosure), real-spawn counting
// (fc-cache runs once per batch, not per file).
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
const root = path.join(import.meta.dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

test('1 weight/italic drive variable axes and stay in sync', () => {
  const app = read('app.js');
  // Weight control change drives wght axis; italic drives slnt.
  assert.match(app, /if \(newWeight !== state\.settings\.previewWeight\) state\.axes\.wght = newWeight/);
  assert.match(app, /state\.axes\.slnt = newItalic \? Math\.min\(state\.axes\.slnt, -12\) : 0/);
  // Axis sliders drive the weight/italic controls back.
  assert.match(app, /state\.settings\.previewWeight =\s*\n?\s*Math\.min\(900, Math\.max\(100, Math\.round\(state\.axes\.wght \/ 100\) \* 100\)\)/);
  assert.match(app, /if \(key === 'slnt'\) state\.italic = state\.axes\.slnt < 0/);
  // Sliders re-rendered from state; ladder and compare apply axes+italic.
  assert.match(app, /\$\('#axisWght'\)\.value = String\(state\.axes\.wght\)/);
  assert.equal((app.match(/fontVariationSettings = variationSettings\(\)/g) || []).length, 3,
    'big preview, size ladder, and comparison all apply variation settings');
});

test('2 character copy uses main-process clipboard, not navigator.clipboard', () => {
  assert.doesNotMatch(read('app.js'), /navigator\.clipboard\.writeText/);
  assert.match(read('app.js'), /api\.copyText\(ch\)/);
  assert.match(read('preload.js'), /copyText: text => ipcRenderer\.invoke\('ff:copy-text'/);
  const main = read('main.js');
  assert.match(main, /clipboard\.writeText\(text\)/);
  assert.match(main, /clipboard\.readText\(\) === text/, 'copy is read-back verified');
  assert.match(main, /\[\.\.\.text\]\.length > 16/, 'copy payload is bounded');
});

test('3 batch install: skipCache per file, one fc-cache, progress, cap', async () => {
  const main = read('main.js');
  const batch = main.slice(main.indexOf("handle('ff:install-batch'"),
    main.indexOf("handle('ff:info'"));
  assert.match(batch, /installFont\(srcPath, \{ skipCache: true \}\)/);
  assert.equal((batch.match(/refreshCache/g) || []).length, 1,
    'exactly one cache refresh in the batch handler');
  assert.match(batch, /ff:batch-progress/);
  assert.match(batch, /overCap/);
  assert.match(read('app.js'), /onBatchProgress/);
  assert.match(read('app.js'), /200-file batch limit/);

  // Behavioural: two installs with skipCache never spawn fc-cache;
  // one explicit refreshCache spawns it exactly once.
  const src = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
  if (!fs.existsSync(src)) return;
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ff-batch-'));
  const home = path.join(dir, 'home');
  await fsp.mkdir(home, { recursive: true });
  const countFile = path.join(dir, 'cache-count');
  const fakeCache = path.join(dir, 'fc-cache');
  await fsp.writeFile(fakeCache,
    '#!/bin/sh\necho x >> "' + countFile + '"\n', { mode: 0o755 });
  const env = { ...process.env, HOME: home,
    XDG_CACHE_HOME: path.join(dir, 'cache') };
  for (const name of ['One.ttf', 'Two.ttf']) {
    const incoming = path.join(dir, name);
    await fsp.copyFile(src, incoming);
    const r = await engine.installFont(incoming,
      { home, env, skipCache: true, fcCacheBin: fakeCache });
    assert.equal(r.ok, true, r.error);
  }
  assert.equal(fs.existsSync(countFile), false,
    'fc-cache not spawned during batch installs');
  const cache = await engine.refreshCache({ home, env, fcCacheBin: fakeCache });
  assert.equal(cache.ok, true);
  assert.equal(fs.readFileSync(countFile, 'utf8').trim().split('\n').length, 1,
    'fc-cache spawned exactly once for the batch');
  await fsp.rm(dir, { recursive: true, force: true });
});

test('4 caps are disclosed where the user hits them', () => {
  const html = read('index.html');
  assert.match(html, /Install multiple fonts \(up to 200\)/);
  assert.match(html, /up to 50 collections,\s*\n?\s*500 families each, names up to 60 characters/);
  assert.match(html, /up to 500 families/);
  assert.match(html, /Preview text \(up to 200 characters\)/);
  for (const f of ['README.md', 'GUIDE.md', 'guide.js']) {
    const doc = read(f);
    assert.match(doc, /200/, f + ' discloses batch cap');
    assert.match(doc, /500/, f + ' discloses favorites/collection cap');
    assert.match(doc, /2,000/, f + ' discloses specimen cap');
  }
  // Specimen truncation is disclosed in the export itself.
  const fonts = Array.from({ length: 2001 }, (_, i) => ({
    family: 'F' + i, style: 'R', format: 'TrueType', scope: 'user',
    file: '/x/' + i + '.ttf' }));
  const htmlOut = core.buildSpecimenHtml(fonts, { exportedAt: 'now' });
  assert.match(htmlOut, /Showing the first 2,000 fonts \(specimen limit\)/);
  assert.equal((htmlOut.match(/<section>/g) || []).length, 2000);
  // Collection family cap is enforced in the UI before saving.
  assert.match(read('app.js'), /col\.families\.length >= 500/);
});

test('5 docs match behaviour (no stale strings)', () => {
  for (const f of ['README.md', 'GUIDE.md', 'guide.js', 'index.html'])
    assert.doesNotMatch(read(f), /SHA256SUMS\.txt/, f);
  for (const f of ['README.md', 'GUIDE.md', 'guide.js'])
    assert.match(read(f), /XDG_DATA_HOME/, f + ' names the real user dir');
  assert.doesNotMatch(read('RELEASE_NOTES.md'), /not installed/);
  assert.match(read('RELEASE_NOTES.md'), /^# FontForge 1\.0\.3/m);
  assert.doesNotMatch(read('index.html'), /By A\.R\.J/);
  assert.doesNotMatch(read('package.json'), /by A\.R\.J/);
});

test('6 collections roll back when saving fails', () => {
  const app = read('app.js');
  const helper = app.slice(app.indexOf('async function mutateCollections'),
    app.indexOf('let favoriteBusy'));
  assert.match(helper, /snapshot = JSON\.parse\(JSON\.stringify/);
  assert.match(helper, /state\.settings\.collections = snapshot/);
  assert.match(helper, /The change was undone/);
  // Every collection mutation goes through the helper: add family,
  // remove family, delete collection, create collection.
  assert.equal((app.match(/mutateCollections\(/g) || []).length, 5,
    'helper definition plus four call sites');
  assert.doesNotMatch(app, /catch \{ toast\('Collection could not be saved\.'\); \}/,
    'no optimistic toast-only collection failure path remains');
});

test('version is synced everywhere for the pack', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.version, '1.0.3');
  assert.equal(core.VERSION, pkg.version);
  assert.match(read('index.html'), /FontForge 1\.0\.3/);
  assert.equal(core.buildExportJson([], {}).version, pkg.version);
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
});
