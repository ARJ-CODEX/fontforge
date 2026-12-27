// Fresh4 round tests: reviewer findings A-F, expanded formats,
// Arabic/Persian handling, and free complete features. Techniques:
// boundary value + equivalence partitioning (magic headers),
// decision table (refresh cancel), property-style fuzz (parser ids),
// round-trip (backup), state transition (collections migration).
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

test('A refresh cancel keeps previous list (renderer decision table)', () => {
  const app = read('app.js');
  const i = app.indexOf("result.code === 'CANCELLED'");
  assert.ok(i > 0, 'cancel branch exists');
  const branch = app.slice(i, i + 400);
  assert.match(branch, /renderAll\(\)/);
  assert.match(branch, /Refresh cancelled/);
  assert.doesNotMatch(branch, /state\.fonts = \[\]|state\.ok = false/);
});

test('A timeout is distinct from cancellation in engine', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ff-to-'));
  const fake = path.join(dir, 'fc-list');
  await fsp.writeFile(fake, '#!/bin/sh\nsleep 5\n', { mode: 0o755 });
  const r = await engine.runCommand(fake, [], { timeoutMs: 300 });
  assert.equal(r.code, 'TIMEOUT');
  await fsp.rm(dir, { recursive: true, force: true });
});

test('B no stale prebuilt packages in source tree', () => {
  assert.equal(fs.existsSync(path.join(root, 'release')), false, 'release removed');
  // dist/ may hold the current final pack only; stale-version
  // artifacts (the fresh3 finding) must never reappear.
  const dist = path.join(root, 'dist');
  if (fs.existsSync(dist))
    for (const name of fs.readdirSync(dist))
      assert.doesNotMatch(name, /FontForge-1\.0\.[12]-/, name);
  assert.doesNotMatch(read('README.md'), /FontForge-1\.0\.2/);
  assert.match(read('README.md'), /does not contain prebuilt packages/);
});

test('C separator in family/style never merges distinct faces', () => {
  const fonts = [
    { family: 'A|B', style: 'C', file: '/x/1.ttf', scope: 'user' },
    { family: 'A', style: 'B|C', file: '/x/2.ttf', scope: 'user' },
  ];
  assert.equal(core.duplicateGroups(fonts).length, 0);
  const txt = '/x/a.ttf\tFam|One\tRegular\tTrueType\tX\n' +
    '/x/a.ttf\tFam\tOne|Regular\tTrueType\tY\n';
  assert.equal(core.parseFcList(txt, '/home/u', '').length, 2);
  // property-style: random separator placements stay distinct
  let seed = 42;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let n = 0; n < 200; n++) {
    const a = 'F'.repeat(1 + Math.floor(rnd() * 5));
    const b = 'S'.repeat(1 + Math.floor(rnd() * 5));
    const pair = [
      { family: a + '|' + b, style: 'R', file: '/x/1.ttf', scope: 'user' },
      { family: a, style: b + '|R', file: '/x/2.ttf', scope: 'user' },
    ];
    assert.equal(core.duplicateGroups(pair).length, 0);
  }
});

test('D single shared collator, no per-comparison localeCompare', () => {
  const app = read('app.js');
  assert.match(app, /const collator = new Intl\.Collator/);
  assert.doesNotMatch(app, /localeCompare/);
});

test('E symlinked XDG_DATA_HOME installs; symlinked fonts/ refused', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ff-xdglink-'));
  const home = path.join(dir, 'home');
  const realData = path.join(dir, 'real-data');
  const xdgLink = path.join(home, 'xdg-link');
  await fsp.mkdir(home, { recursive: true });
  await fsp.mkdir(realData, { recursive: true });
  await fsp.symlink(realData, xdgLink);
  const src = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
  if (!fs.existsSync(src)) return;
  const incoming = path.join(dir, 'In.ttf');
  await fsp.copyFile(src, incoming);
  const env = { ...process.env, HOME: home, XDG_DATA_HOME: xdgLink,
    XDG_CACHE_HOME: path.join(dir, 'cache') };
  const r = await engine.installFont(incoming, { home, env });
  assert.equal(r.ok, true, r.error);
  assert.ok(fs.existsSync(path.join(realData, 'fonts', 'In.ttf')));
  const listed = await engine.listFonts({ home, env });
  assert.ok(listed.fonts.some(f => f.scope === 'user' && f.file.endsWith('/fonts/In.ttf')));
  // fonts/ itself a symlink must still be refused
  const dir2 = await fsp.mkdtemp(path.join(os.tmpdir(), 'ff-fontlink-'));
  const home2 = path.join(dir2, 'home'), xdg2 = path.join(dir2, 'xdg');
  await fsp.mkdir(path.join(home2), { recursive: true });
  await fsp.mkdir(xdg2, { recursive: true });
  await fsp.symlink(dir2, path.join(xdg2, 'fonts'));
  const env2 = { ...process.env, HOME: home2, XDG_DATA_HOME: xdg2,
    XDG_CACHE_HOME: path.join(dir2, 'cache') };
  const r2 = await engine.installFont(incoming, { home: home2, env: env2 });
  assert.equal(r2.ok, false);
  assert.match(r2.error, /symbolic link/);
  await fsp.rm(dir, { recursive: true, force: true });
  await fsp.rm(dir2, { recursive: true, force: true });
});

test('F settings failure default preview text matches core default', () => {
  assert.match(read('app.js'),
    /previewText: 'The quick brown fox jumps over the lazy dog 0123456789'/);
  assert.equal(core.validateSettings(null).previewText, core.DEFAULT_PREVIEW_TEXT);
});

test('formats: magic boundary/equivalence per format', () => {
  const woff = Buffer.concat([Buffer.from('wOFF'), Buffer.alloc(40)]);
  const woff2 = Buffer.concat([Buffer.from('wOF2'), Buffer.alloc(44)]);
  assert.equal(core.validateFontMagic(woff, 'woff').ok, true);
  assert.equal(core.validateFontMagic(woff2, 'woff2').ok, true);
  assert.equal(core.validateFontMagic(woff.subarray(0, 43), 'woff').ok, false, 'truncated woff');
  assert.equal(core.validateFontMagic(woff2.subarray(0, 47), 'woff2').ok, false, 'truncated woff2');
  assert.equal(core.validateFontMagic(woff, 'woff2').ok, false, 'fake extension');
  assert.equal(core.validateFontMagic(woff2, 'woff').ok, false, 'fake extension');
  const ttc = Buffer.alloc(16); ttc.write('ttcf', 0, 'latin1'); ttc.writeUInt32BE(2, 8);
  assert.equal(core.validateFontMagic(ttc, 'ttc').ok, true);
  assert.equal(core.validateFontMagic(ttc, 'otc').ok, true);
  assert.equal(core.validateFontMagic(ttc, 'ttf').ok, false);
  const ttc0 = Buffer.alloc(16); ttc0.write('ttcf', 0, 'latin1'); ttc0.writeUInt32BE(0, 8);
  assert.equal(core.validateFontMagic(ttc0, 'ttc').ok, false, 'zero faces');
  const ttcBig = Buffer.alloc(16); ttcBig.write('ttcf', 0, 'latin1'); ttcBig.writeUInt32BE(9999, 8);
  assert.equal(core.validateFontMagic(ttcBig, 'ttc').ok, false, 'absurd faces');
  assert.equal(core.validateFontMagic(ttc.subarray(0, 8), 'ttc').ok, false, 'truncated ttcf');
  for (const ext of ['ttf', 'otf', 'woff', 'woff2', 'ttc', 'otc'])
    assert.equal(core.sanitizeFontFilename('My Font.' + ext), 'My-Font.' + ext);
});

test('formats: real TTC install lists faces, removal works', async () => {
  const src = '/usr/share/fonts/opentype/noto/NotoSerifCJK-Regular.ttc';
  if (!fs.existsSync(src)) return;
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ff-ttc-'));
  const home = path.join(dir, 'home'), xdg = path.join(dir, 'xdg');
  await fsp.mkdir(home, { recursive: true });
  const incoming = path.join(dir, 'Cjk.ttc');
  await fsp.copyFile(src, incoming);
  const env = { ...process.env, HOME: home, XDG_DATA_HOME: xdg,
    XDG_CACHE_HOME: path.join(dir, 'cache') };
  const r = await engine.installFont(incoming, { home, env });
  assert.equal(r.ok, true, r.error);
  const listed = await engine.listFonts({ home, env });
  const faces = listed.fonts.filter(f => f.file === r.dest);
  assert.ok(faces.length >= 2, 'collection faces listed: ' + faces.length);
  const rm = await engine.removeFont(r.dest, { home, env, confirmName: 'Cjk.ttc' });
  assert.equal(rm.ok, true, rm.error);
  await fsp.rm(dir, { recursive: true, force: true });
});

test('Arabic/Persian: install, family round-trip, removal via engine', async () => {
  const src = '/usr/share/fonts/truetype/noto/NotoNaskhArabic-Regular.ttf';
  if (!fs.existsSync(src)) return;
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ff-ar-'));
  const home = path.join(dir, 'home'), xdg = path.join(dir, 'xdg');
  await fsp.mkdir(home, { recursive: true });
  const incoming = path.join(dir, 'Naskh.ttf');
  await fsp.copyFile(src, incoming);
  const env = { ...process.env, HOME: home, XDG_DATA_HOME: xdg,
    XDG_CACHE_HOME: path.join(dir, 'cache') };
  const r = await engine.installFont(incoming, { home, env });
  assert.equal(r.ok, true, r.error);
  assert.match(r.family, /Noto Naskh Arabic/);
  const listed = await engine.listFonts({ home, env });
  assert.ok(listed.fonts.some(f => f.file === r.dest && /Arabic/.test(f.family)));
  // Arabic family name in fc-list text parses unmangled
  const parsed = core.parseFcList(
    '/x/a.ttf\tخط عربي\tRegular\tTrueType\tخط عربي\n', '/home/u', '');
  assert.equal(parsed[0].family, 'خط عربي');
  const rm = await engine.removeFont(r.dest, { home, env, confirmName: 'Naskh.ttf' });
  assert.equal(rm.ok, true, rm.error);
  await fsp.rm(dir, { recursive: true, force: true });
});

test('RTL: dir=auto on preview surfaces, unicode-bidi plaintext', () => {
  const html = read('index.html'), app = read('app.js'), css = read('style.css');
  assert.match(html, /id="previewText"[^>]*dir="auto"/);
  assert.match(html, /id="previewBig" dir="auto"/);
  assert.match(app, /sample\.dir = 'auto'/);
  assert.match(css, /unicode-bidi:plaintext/);
});

test('collections migration preserves favorites, bounds enforced', () => {
  const old = core.validateSettings({ favorites: ['DejaVu Sans'] });
  assert.deepEqual(old.favorites, ['DejaVu Sans']);
  assert.deepEqual(old.collections, []);
  const s = core.validateSettings({ collections: [
    { name: 'Project', families: ['A', 'a', 'B'] },
    { name: 'project', families: ['C'] },
    { name: '', families: [] },
    'junk',
  ] });
  assert.equal(s.collections.length, 1);
  assert.deepEqual(s.collections[0].families, ['A', 'B']);
});

test('backup round-trip and hostile backup rejected', () => {
  const settings = core.validateSettings({
    favorites: ['X'], collections: [{ name: 'P', families: ['Y'] }],
    previewText: 'سلام دنیا',
  });
  const back = core.parseBackup(JSON.parse(JSON.stringify(
    core.buildBackup(settings, '2026-12-27T00:00:00Z'))));
  assert.deepEqual(back.favorites, ['X']);
  assert.deepEqual(back.collections, [{ name: 'P', families: ['Y'] }]);
  assert.equal(back.previewText, 'سلام دنیا');
  assert.equal(core.parseBackup({ app: 'Other' }), null);
  assert.equal(core.parseBackup(null), null);
  assert.equal(core.parseBackup('x'), null);
});

test('specimen escapes hostile names and keeps RTL sample', () => {
  const html = core.buildSpecimenHtml([
    { family: '<script>alert(1)</script>', style: 'R', format: 'TrueType',
      scope: 'user', file: '/x/<b>.ttf' },
  ], { previewText: 'سلام <b>دنیا</b>', exportedAt: 'now' });
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /dir="auto"/);
  assert.match(html, /سلام/);
});

test('metadata: fontInfo reads real font, rejects bad paths', async () => {
  const src = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
  if (!fs.existsSync(src)) return;
  const r = await engine.fontInfo(src);
  assert.equal(r.ok, true, r.error);
  assert.match(r.faces[0].family, /DejaVu Sans/);
  assert.equal((await engine.fontInfo('/etc/passwd')).ok, false);
  assert.equal((await engine.fontInfo('relative.ttf')).ok, false);
});

test('icons: three links in drawer and fixed footer, no By A.R.J label', () => {
  const html = read('index.html');
  assert.equal((html.match(/arj-links/g) || []).length, 2);
  for (const url of ['https://github.com/ARJ-CODEX',
    'https://arj-apps.pages.dev', 'https://arj-donate.pages.dev'])
    assert.equal(html.split(url).length - 1, 2, url);
  assert.equal((html.match(/© A\.R\.J/g) || []).length, 2);
  assert.doesNotMatch(html, /By A\.R\.J/);
  assert.match(read('style.css'), /\.arj-footer\{position:fixed/);
});
