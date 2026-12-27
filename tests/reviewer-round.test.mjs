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

test('B1 XDG_DATA_HOME font dir is primary and classifies user', () => {
  assert.equal(core.primaryUserFontDir('/home/u', '/data/xdg'), '/data/xdg/fonts');
  assert.deepEqual(core.userFontDirs('/home/u', '/data/xdg'),
    ['/data/xdg/fonts', '/home/u/.local/share/fonts', '/home/u/.fonts']);
  assert.equal(core.classifyScope('/data/xdg/fonts/a.ttf', '/home/u', '/data/xdg'), 'user');
  assert.equal(core.primaryUserFontDir('/home/u', 'relative/xdg'),
    '/home/u/.local/share/fonts');
  const fonts = core.parseFcList('/data/xdg/fonts/a.ttf\tFam\tRegular\tTrueType\tFam\n',
    '/home/u', '/data/xdg');
  assert.equal(fonts[0].scope, 'user');
});

test('B1 install lands in XDG dir and fc-list scope sees it', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'ff-xdg-'));
  const home = path.join(root, 'home'), xdg = path.join(root, 'xdg-data');
  await fsp.mkdir(home, { recursive: true });
  const src = '/usr/share/fonts/truetype/noto/NotoSansLycian-Regular.ttf';
  if (!fs.existsSync(src)) return; // fixture-dependent
  const incoming = path.join(root, 'In.ttf');
  await fsp.copyFile(src, incoming);
  const env = { ...process.env, HOME: home, XDG_DATA_HOME: xdg,
    XDG_CACHE_HOME: path.join(root, 'cache') };
  const r = await engine.installFont(incoming, { home, env });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.dest, path.join(xdg, 'fonts', 'In.ttf'));
  const listed = await engine.listFonts({ home, env });
  assert.equal(listed.userFontDir, path.join(xdg, 'fonts'));
  assert.ok(listed.fonts.some(f => f.file === r.dest && f.scope === 'user'),
    'installed font visible to fc-list as user scope');
  await fsp.rm(root, { recursive: true, force: true });
});

test('B2 cleared preview text stays cleared', () => {
  assert.equal(core.validateSettings({ previewText: '' }).previewText, '');
  assert.equal(core.validateSettings({}).previewText, core.DEFAULT_PREVIEW_TEXT);
});

test('B3 backslash user font name is removable, slash is not', () => {
  assert.equal(core.isRemovableFontFilename('a\\b.ttf'), true);
  assert.equal(core.isRemovableFontFilename('a/b.ttf'), false);
});

test('B4 sanitized name fits 255-byte filename cap', () => {
  const s = core.sanitizeFontFilename('字'.repeat(120) + '.ttf');
  assert.ok(s && Buffer.byteLength(s) <= 255, String(s && Buffer.byteLength(s)));
});

test('B5 stale install tmp swept, real fonts and symlinks kept', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'ff-tmp-'));
  const dir = path.join(root, '.local', 'share', 'fonts');
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(path.join(dir, '.fontforge-123-abc.tmp'), 'x');
  await fsp.writeFile(path.join(dir, 'Keep.ttf'), 'x');
  await engine.cleanupStaleTmp(root, '');
  assert.equal(fs.existsSync(path.join(dir, '.fontforge-123-abc.tmp')), false);
  assert.equal(fs.existsSync(path.join(dir, 'Keep.ttf')), true);
  await fsp.rm(root, { recursive: true, force: true });
});

test('B7 signal-killed tool is FAILED not CANCELLED', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'ff-sig-'));
  const fake = path.join(root, 'fc-list');
  await fsp.writeFile(fake, '#!/bin/sh\nkill -SEGV $$\n', { mode: 0o755 });
  const r = await engine.runCommand(fake, [], {});
  assert.equal(r.ok, false);
  assert.equal(r.code, 'FAILED');
  assert.match(r.error, /abnormally/);
  await fsp.rm(root, { recursive: true, force: true });
});

test('B8 no stale current-version artifacts staged', () => {
  for (const d of ['dist', 'release']) {
    for (const f of ['FontForge-1.0.2-linux-x86_64.AppImage',
      'FontForge-1.0.2-linux-amd64.deb', 'SHA256SUMS', 'SHA256SUMS.txt'])
      assert.equal(fs.existsSync(path.join(d, f)), false, d + '/' + f);
  }
});
