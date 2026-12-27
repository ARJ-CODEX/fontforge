// FontForge simulation by A.R.J: seeded fake home, real fixture fonts,
// hostile names/magic/symlinks, install/remove/search/export/cancel,
// and fail-closed behaviour when fc-list is missing. Nothing outside the
// temporary directory is modified.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const core = require('../core.js');
const engine = require('../engine.js');

let checks = 0, failures = 0;
function check(name, cond, detail = '') {
  checks++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  if (!cond) failures++;
}

const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'fontforge-sim-'));
const home = path.join(root, 'home');
const incoming = path.join(root, 'incoming');
await fsp.mkdir(home, { recursive: true });
await fsp.mkdir(incoming, { recursive: true });
const env = { ...process.env, HOME: home, XDG_CACHE_HOME: path.join(home, '.cache'),
  XDG_DATA_HOME: path.join(home, '.local', 'share') };
const opts = { home, env };

// Fixture: any real TrueType font already on the system. Search common
// locations instead of hard-coding one distribution's font package, so
// the simulation is reproducible off the author's system.
function findFixtureFont() {
  const roots = ['/usr/share/fonts', '/usr/local/share/fonts',
    path.join(os.homedir(), '.local', 'share', 'fonts')];
  for (const rootDir of roots) {
    const stack = [rootDir];
    while (stack.length) {
      const dir = stack.pop();
      let entries;
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
      catch { continue; }
      for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) stack.push(full);
        else if (/\.ttf$/i.test(e.name)) {
          try { if (fs.statSync(full).size >= 128) return full; } catch {}
        }
      }
    }
  }
  return null;
}
const fixtureSrc = findFixtureFont();
check('fixture font exists', !!fixtureSrc, fixtureSrc || 'no .ttf found');
if (!fixtureSrc) { console.log('simulate: ' + checks + ' checks, ' + failures + ' failures'); process.exit(1); }
const fixture = path.join(incoming, 'NotoSansLycian-Regular.ttf');
await fsp.copyFile(fixtureSrc, fixture);

try {
  // Baseline list (system fonts visible, no user fonts yet).
  let listed = await engine.listFonts(opts);
  check('list succeeds via fc-list', listed.ok, `${listed.summary.total} fonts`);
  check('no user fonts before install', listed.summary.user === 0);
  check('counts are consistent', listed.summary.total ===
    listed.summary.user + listed.summary.system + listed.summary.other);
  check('every font has family/style/file', listed.fonts.every(f => f.family && f.style && f.file.startsWith('/')));

  // Fail closed when fc-list is missing.
  const missing = await engine.listFonts({ ...opts, fcListBin: 'fontforge-no-such-fc-list' });
  check('missing fc-list fails closed', !missing.ok && missing.fonts.length === 0 &&
    missing.error.includes('fontconfig'));

  // Hostile magic: text renamed to .ttf.
  const fake = path.join(incoming, 'Fake.ttf');
  await fsp.writeFile(fake, 'This is not a font at all. '.repeat(20));
  let r = await engine.installFont(fake, opts);
  check('hostile magic rejected', !r.ok && /do not match|not/.test(r.error), r.error);

  // Hostile extension and oversize/undersize.
  const exe = path.join(incoming, 'evil.exe');
  await fsp.copyFile(fixtureSrc, exe);
  r = await engine.installFont(exe, opts);
  check('wrong extension rejected', !r.ok);
  const tiny = path.join(incoming, 'Tiny.ttf');
  await fsp.writeFile(tiny, Buffer.from([0, 1, 0, 0]));
  r = await engine.installFont(tiny, opts);
  check('undersize font rejected', !r.ok);

  // Symlink source rejected.
  const linkSrc = path.join(incoming, 'Link.ttf');
  await fsp.symlink(fixture, linkSrc);
  r = await engine.installFont(linkSrc, opts);
  check('symlink source rejected', !r.ok && /Symbolic/.test(r.error));

  // Install the real fixture.
  r = await engine.installFont(fixture, opts);
  check('install succeeds', r.ok, r.dest || r.error);
  check('installed into ~/.local/share/fonts',
    r.dest === path.join(home, '.local', 'share', 'fonts', 'NotoSansLycian-Regular.ttf'));
  check('fc-cache refreshed without warning', r.ok && !r.cacheWarning, r.cacheWarning || '');

  listed = await engine.listFonts(opts);
  const userFonts = listed.fonts.filter(f => f.scope === 'user');
  check('installed font listed as user scope', userFonts.length >= 1,
    userFonts.map(f => f.family).join(', '));
  check('installed font has size and format',
    userFonts.every(f => f.sizeBytes > 0 && f.format));
  const installedFamily = userFonts.length ? userFonts[0].family : '';
  const found = core.filterFonts(listed.fonts,
    { query: installedFamily.toLowerCase(), scope: 'user' });
  check('search finds installed font', found.length >= 1, installedFamily);
  check('duplicate detected (user copy + system original)',
    listed.duplicates.some(g => g.family === installedFamily),
    JSON.stringify(listed.duplicates.filter(g => g.family === installedFamily)));

  // Overwrite requires confirmation; cancel path leaves file untouched.
  const before = await fsp.readFile(r.dest);
  const second = await engine.installFont(fixture, opts);
  check('overwrite without confirm refused with needsConfirm',
    !second.ok && second.needsConfirm === true);
  const afterCancel = await fsp.readFile(r.dest);
  check('cancelled overwrite leaves file byte-identical', before.equals(afterCancel));
  const confirmed = await engine.installFont(fixture, { ...opts, confirmOverwrite: true });
  check('confirmed overwrite succeeds', confirmed.ok);

  // Hostile file name is sanitized into the fonts directory only.
  const hostileName = path.join(incoming, '...My Font (final)!.ttf');
  await fsp.copyFile(fixtureSrc, hostileName);
  r = await engine.installFont(hostileName, opts);
  check('hostile name sanitized and installed safely', r.ok &&
    path.dirname(r.dest) === path.join(home, '.local', 'share', 'fonts') &&
    !r.fileName.includes(' ') && !r.fileName.startsWith('.'), r.fileName || r.error);

  // Symlink destination file is never replaced.
  const destDir = path.join(home, '.local', 'share', 'fonts');
  await fsp.symlink('/etc/passwd', path.join(destDir, 'Trap.ttf'));
  const trapSrc = path.join(incoming, 'Trap.ttf');
  await fsp.copyFile(fixtureSrc, trapSrc);
  r = await engine.installFont(trapSrc, { ...opts, confirmOverwrite: true });
  check('symlink destination never replaced', !r.ok && /symbolic link/i.test(r.error));
  check('symlink target untouched',
    (await fsp.lstat(path.join(destDir, 'Trap.ttf'))).isSymbolicLink());

  // Export from fresh list data.
  listed = await engine.listFonts(opts);
  const text = core.buildExportText(listed.fonts, { exportedAt: new Date().toISOString() });
  const json = core.buildExportJson(listed.fonts, { favorites: ['Noto Sans Lycian'] });
  check('text export contains installed font', text.includes('NotoSansLycian-Regular.ttf'));
  check('JSON export counts match list', json.count === listed.fonts.length &&
    json.summary.user >= 2 && json.duplicates.length >= 1);

  // Favorites round-trip through settings validation + a file.
  const settings = core.validateSettings({ favorites: ['Noto Sans Lycian', 'nOT0', 'Noto Sans Lycian'],
    previewText: 'Preview 123', previewSize: 48, previewWeight: 700 });
  const settingsFile = path.join(root, 'settings.json');
  await fsp.writeFile(settingsFile, JSON.stringify(settings));
  const reloaded = core.validateSettings(JSON.parse(await fsp.readFile(settingsFile, 'utf8')));
  check('favorites and preview settings persist', reloaded.favorites.includes('Noto Sans Lycian') &&
    reloaded.previewSize === 48 && reloaded.previewWeight === 700);

  // Removal guards: system font, wrong confirm, symlink, traversal.
  const systemFont = listed.fonts.find(f => f.scope === 'system');
  r = await engine.removeFont(systemFont.file, { ...opts, confirmName: path.basename(systemFont.file) });
  check('system font removal refused', !r.ok && /never removed/.test(r.error));
  check('system font still exists', fs.existsSync(systemFont.file));
  const userFont = listed.fonts.find(f => f.scope === 'user' &&
    f.file.endsWith('NotoSansLycian-Regular.ttf'));
  r = await engine.removeFont(userFont.file, { ...opts, confirmName: 'wrong.ttf' });
  check('removal with wrong exact name refused', !r.ok && fs.existsSync(userFont.file));
  r = await engine.removeFont(path.join(destDir, 'Trap.ttf'), { ...opts, confirmName: 'Trap.ttf' });
  check('symlink removal refused', !r.ok &&
    (await fsp.lstat(path.join(destDir, 'Trap.ttf'))).isSymbolicLink());
  r = await engine.removeFont(path.join(destDir, '..', '..', '..', 'etc', 'passwd'),
    { ...opts, confirmName: 'passwd' });
  check('traversal removal refused', !r.ok);

  // Exact-confirm removal succeeds and refreshes cache.
  r = await engine.removeFont(userFont.file,
    { ...opts, confirmName: 'NotoSansLycian-Regular.ttf' });
  check('user font removal succeeds', r.ok && !fs.existsSync(userFont.file), r.error || '');
  check('removal fc-cache without warning', r.ok && !r.cacheWarning, r.cacheWarning || '');
  listed = await engine.listFonts(opts);
  check('removed font no longer listed as user',
    !listed.fonts.some(f => f.file === userFont.file));

  // Cancellation: a fake slow fc-list is killed by cancelJob.
  const slowBin = path.join(root, 'slow-fc-list');
  await fsp.writeFile(slowBin, '#!/bin/sh\nsleep 30\n', { mode: 0o755 });
  const pending = engine.listFonts({ ...opts, fcListBin: slowBin, jobId: 'sim-cancel' });
  await new Promise(res => setTimeout(res, 300));
  check('slow job tracked', engine.activeChildren() === 1);
  check('cancelJob kills the job', engine.cancelJob('sim-cancel') === true);
  const cancelled = await pending;
  check('cancelled list reports failure, no invented data',
    !cancelled.ok && cancelled.fonts.length === 0);
  await new Promise(res => setTimeout(res, 200));
  check('no zombie/orphan children remain', engine.activeChildren() === 0);
} finally {
  engine.killAllChildren();
  await fsp.rm(root, { recursive: true, force: true });
}

console.log(failures ? `\nSimulation: ${failures}/${checks} FAILURES`
  : `\nSimulation: all ${checks} checks passed`);
process.exit(failures ? 1 : 0);
