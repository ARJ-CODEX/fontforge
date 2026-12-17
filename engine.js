'use strict';
/* FontForge engine by A.R.J. Runs only fixed fontconfig commands with
   argument arrays (execFile, never a shell), validates every path, and
   tracks child processes so none survive quit or cancellation. */
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const core = require('./core');

const FC_LIST_FORMAT = '%{file}\t%{family}\t%{style}\t%{fontformat}\t%{fullname}\n';
const children = new Map(); // jobId -> ChildProcess
let mutating = false; // one install/remove at a time

/* Process runner (GameBoostForge similar-bug audit, 2026-12-17).
   A wrapper that settles only on 'close' hangs forever when a grandchild
   inherits the stdout/stderr pipes, and killing only the direct child
   orphans that grandchild. This runner spawns the child in its own
   process group, settles on 'exit' after a short pipe-drain grace (or on
   'close', whichever comes first), group-kills any pipe-holding
   grandchild, and on timeout escalates SIGTERM -> SIGKILL to the whole
   group and always settles. */
function killProcessGroup(child, signal) {
  if (!child) return false;
  if (child.pid != null) {
    try { process.kill(-child.pid, signal); return true; } catch {}
  }
  try { return child.kill(signal); } catch { return false; }
}
function runProcess(cmd, args, opts = {}) {
  const { spawn } = require('child_process');
  const timeoutMs = opts.timeoutMs == null ? 30000 : opts.timeoutMs;
  const maxBuffer = opts.maxBuffer || 4_000_000;
  return new Promise(resolve => {
    let out = '', err = '', done = false, timedOut = false;
    let exitCode = null, exitSignal = null, spawnError = null;
    let child = null;
    const timers = [];
    const later = (ms, fn) => { const t = setTimeout(fn, ms); timers.push(t); return t; };
    function settle() {
      if (done) return; done = true;
      for (const t of timers) clearTimeout(t);
      if (child) {
        try { if (child.stdout) child.stdout.destroy(); } catch {}
        try { if (child.stderr) child.stderr.destroy(); } catch {}
      }
      if (opts.onSettle && child) { try { opts.onSettle(child); } catch {} }
      resolve({ code: spawnError ? -1 : (exitCode == null ? -1 : exitCode),
        signal: exitSignal, out, err: spawnError || err, timedOut,
        maxBufferExceeded: !!settle.maxBufferExceeded });
    }
    try {
      child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'],
        shell: false, detached: true, env: opts.env || process.env,
        windowsHide: true });
    } catch (e) { spawnError = String(e && e.message || e); return settle(); }
    if (opts.onSpawn) { try { opts.onSpawn(child); } catch {} }
    if (child.stdout) child.stdout.on('data', d => {
      if (opts.onStdout) { try { opts.onStdout(d); } catch {} }
      else if (out.length < maxBuffer) out += d;
      if (!opts.onStdout && out.length >= maxBuffer && !settle.maxBufferExceeded) {
        settle.maxBufferExceeded = true;
        killProcessGroup(child, 'SIGTERM');
        later(500, () => killProcessGroup(child, 'SIGKILL'));
        later(1200, settle);
      }
    });
    if (child.stderr) child.stderr.on('data', d => {
      const text = d.toString();
      if (err.length < 400_000) err += text;
      if (opts.onStderr) { try { opts.onStderr(text); } catch {} }
    });
    child.on('error', e => { spawnError = String(e && e.message || e); settle(); });
    child.on('exit', (code, signal) => {
      exitCode = code; exitSignal = signal;
      /* 'close' normally follows at once (pipes drained). If it does not,
         a grandchild is holding the pipes: kill the whole group so it is
         not orphaned, then settle without waiting for 'close'. */
      later(200, () => {
        killProcessGroup(child, 'SIGTERM');
        later(300, () => { killProcessGroup(child, 'SIGKILL'); settle(); });
      });
    });
    child.on('close', (code, signal) => {
      if (exitCode == null) exitCode = code;
      if (!exitSignal) exitSignal = signal;
      settle();
    });
    if (timeoutMs > 0) {
      later(timeoutMs, () => {
        timedOut = true;
        killProcessGroup(child, 'SIGTERM');
        later(700, () => killProcessGroup(child, 'SIGKILL'));
        later(1600, settle); // never hang, even if exit never arrives
      });
    }
  });
}
/* Bounded group kill for quit paths: SIGTERM every group, wait briefly,
   SIGKILL survivors, wait briefly again. Always resolves. */
async function killGroupsAndWait(children, { termMs = 700, killMs = 500 } = {}) {
  const list = [...children].filter(c => c && c.exitCode == null && !c.__arjExited);
  if (!list.length) return;
  const exited = list.map(c => new Promise(res => {
    if (c.exitCode != null) return res();
    const done = () => { c.__arjExited = true; res(); };
    c.once('exit', done); c.once('error', done);
  }));
  for (const c of list) killProcessGroup(c, 'SIGTERM');
  await Promise.race([Promise.all(exited), new Promise(r => setTimeout(r, termMs))]);
  const survivors = list.filter(c => !c.__arjExited && c.exitCode == null);
  for (const c of survivors) killProcessGroup(c, 'SIGKILL');
  if (survivors.length) {
    await Promise.race([Promise.all(exited), new Promise(r => setTimeout(r, killMs))]);
  }
}

/* Resolve a tool name to an absolute path through absolute PATH entries
   only (a relative PATH entry would execute from the current directory).
   An explicit path (tests inject fake binaries) is used as given. */
function resolveBin(bin) {
  if (typeof bin !== 'string' || !bin) return null;
  if (bin.includes('/')) return path.isAbsolute(bin) ? bin : null;
  const dirs = [...(process.env.PATH || '').split(':').filter(d => path.isAbsolute(d)),
    '/usr/local/bin', '/usr/bin', '/bin'];
  for (const dir of dirs) {
    const candidate = path.join(dir, bin);
    try { fs.accessSync(candidate, fs.constants.X_OK); return candidate; } catch {}
  }
  return null;
}
function runCommand(bin, args, opts) {
  const o = opts || {};
  const timeoutMs = o.timeoutMs || 30000;
  const maxBytes = o.maxBytes || 32 * 1024 * 1024;
  /* A reused jobId must never overwrite the tracking record of a running
     child (the first child would become uncancellable/orphaned). */
  if (o.jobId && children.has(o.jobId)) {
    return Promise.resolve({ ok: false, code: 'BUSY',
      error: 'That job is already running.' });
  }
  const exe = resolveBin(bin);
  if (!exe) {
    return Promise.resolve({ ok: false, code: 'ENOENT',
      error: bin + ' was not found on this system.' });
  }
  return runProcess(exe, args, {
    timeoutMs, maxBuffer: maxBytes, env: o.env || process.env,
    onSpawn: child => { if (o.jobId) children.set(o.jobId, child); },
    onSettle: child => { if (o.jobId && children.get(o.jobId) === child) children.delete(o.jobId); },
  }).then(r => {
    if (r.timedOut || r.signal) {
      return { ok: false, code: 'CANCELLED', error: 'The operation was cancelled or timed out.' };
    }
    if (r.maxBufferExceeded) {
      return { ok: false, code: 'FAILED', error: bin + ' produced too much output.' };
    }
    if (r.code !== 0) {
      return { ok: false, code: 'FAILED',
        error: (String(r.err || '').trim().slice(0, 400)) || (bin + ' failed.') };
    }
    return { ok: true, stdout: r.out };
  });
}

function cancelJob(jobId) {
  const child = children.get(jobId);
  if (!child) return false;
  children.delete(jobId);
  killProcessGroup(child, 'SIGTERM');
  setTimeout(() => killProcessGroup(child, 'SIGKILL'), 1500);
  return true;
}
/* Bounded quit cleanup: group SIGTERM, wait, group SIGKILL survivors. */
async function killAllChildren() {
  const list = [...children.values()];
  children.clear();
  await killGroupsAndWait(list);
}
function activeChildren() { return children.size; }

async function listFonts(opts) {
  const o = opts || {};
  const home = o.home || os.homedir();
  const bin = o.fcListBin || 'fc-list';
  const result = await runCommand(bin, ['--format=' + FC_LIST_FORMAT],
    { env: o.env, jobId: o.jobId, timeoutMs: 60000 });
  if (!result.ok) {
    // Fail closed: without fc-list FontForge shows no invented font data
    // and the interface disables install, remove, and export.
    return { ok: false, code: result.code,
      error: result.code === 'ENOENT'
        ? 'fc-list was not found. FontForge needs fontconfig to list fonts. Install fontconfig with your package manager, then press Refresh.'
        : result.error,
      fonts: [], truncated: false, totalFonts: 0,
      summary: core.summarize([], []), duplicates: [] };
  }
  const meta = core.parseFcListMeta(result.stdout, home);
  const fonts = meta.fonts;
  // File sizes via lstat (symlinks are flagged, never silently followed
  // for size of an unrelated target beyond stat of the link itself).
  // Bounded batches: 20,000 fonts must not mean 20,000 concurrent stats.
  for (let i = 0; i < fonts.length; i += 64) {
  await Promise.all(fonts.slice(i, i + 64).map(async f => {
    try {
      const st = await fsp.lstat(f.file);
      f.symlink = st.isSymbolicLink();
      f.sizeBytes = st.isFile() ? st.size : null;
      if (f.symlink) {
        try { const target = await fsp.stat(f.file); if (target.isFile()) f.sizeBytes = target.size; }
        catch { f.sizeBytes = null; }
      }
    } catch { f.sizeBytes = null; }
  }));
  }
  return { ok: true, fonts, truncated: meta.truncated, totalFonts: meta.total,
    summary: core.summarize(fonts, o.favorites || []),
    duplicates: core.duplicateGroups(fonts), userFontDir: core.primaryUserFontDir(home) };
}

async function refreshCache(opts) {
  const o = opts || {};
  const home = o.home || os.homedir();
  const dir = core.primaryUserFontDir(home);
  const result = await runCommand(o.fcCacheBin || 'fc-cache', ['-f', dir],
    { env: o.env, jobId: o.jobId, timeoutMs: 120000, maxBytes: 4 * 1024 * 1024 });
  if (!result.ok) {
    return { ok: false, warning: result.code === 'ENOENT'
      ? 'fc-cache was not found, so the font cache was not refreshed. The font file is in place; applications may need a restart or a fontconfig install to see it.'
      : 'fc-cache did not complete: ' + result.error };
  }
  return { ok: true };
}

/* Reject when any component below home is a symlink, so an install can
   never be redirected outside the user's fonts directory. */
async function assertNoSymlinkComponents(home, dir) {
  const rel = path.relative(home, dir);
  let current = home;
  for (const part of rel.split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    try {
      const st = await fsp.lstat(current);
      if (st.isSymbolicLink())
        return { ok: false, error: 'Refusing to use ' + current + ' because it is a symbolic link.' };
      if (!st.isDirectory())
        return { ok: false, error: current + ' exists and is not a directory.' };
    } catch (err) {
      if (err.code !== 'ENOENT') return { ok: false, error: 'Cannot inspect ' + current + '.' };
      return { ok: true }; // Remaining components do not exist yet.
    }
  }
  return { ok: true };
}

async function installFont(srcPath, opts) {
  if (mutating) return { ok: false, error: 'Another font change is in progress. Wait for it to finish.' };
  mutating = true;
  try { return await installFontInner(srcPath, opts); }
  finally { mutating = false; }
}
async function installFontInner(srcPath, opts) {
  const o = opts || {};
  const home = o.home || os.homedir();
  if (typeof srcPath !== 'string' || !path.isAbsolute(srcPath))
    return { ok: false, error: 'Choose a font file to install.' };
  let st;
  try { st = await fsp.lstat(srcPath); }
  catch { return { ok: false, error: 'The chosen file could not be read.' }; }
  if (st.isSymbolicLink())
    return { ok: false, error: 'Symbolic links are not installed. Choose the real font file.' };
  const realSrc = await fsp.realpath(srcPath).catch(() => null);
  if (!realSrc || ['/proc', '/sys', '/dev'].some(r => realSrc === r || realSrc.startsWith(r + '/')))
    return { ok: false, error: 'Files under /proc, /sys and /dev cannot be installed.' };
  if (!st.isFile()) return { ok: false, error: 'The chosen path is not a regular file.' };
  const sizeCheck = core.validateFontSize(st.size);
  if (!sizeCheck.ok) return sizeCheck;
  const ext = core.extensionOf(srcPath);
  if (!core.FONT_EXTENSIONS.includes(ext))
    return { ok: false, error: 'Only .ttf, .otf, and .woff2 font files can be installed.' };
  const fileName = core.sanitizeFontFilename(path.basename(srcPath));
  if (!fileName)
    return { ok: false, error: 'The file name cannot be made safe for the fonts directory. Rename the file using letters, numbers, dots, dashes, or underscores, then try again.' };
  // Magic bytes from the real file, not the name.
  let head;
  try {
    const handle = await fsp.open(srcPath, 'r');
    try {
      const buf = Buffer.alloc(16);
      const { bytesRead } = await handle.read(buf, 0, 16, 0);
      head = buf.subarray(0, bytesRead);
    } finally { await handle.close(); }
  } catch { return { ok: false, error: 'The chosen file could not be read.' }; }
  const magic = core.validateFontMagic(head, ext);
  if (!magic.ok) return magic;

  const dir = core.primaryUserFontDir(home);
  const linkCheck = await assertNoSymlinkComponents(home, dir);
  if (!linkCheck.ok) return linkCheck;
  await fsp.mkdir(dir, { recursive: true });
  const afterMkdir = await assertNoSymlinkComponents(home, dir);
  if (!afterMkdir.ok) return afterMkdir;

  const dest = path.join(dir, fileName);
  if (!core.isPathInside(dest, dir))
    return { ok: false, error: 'The destination file name is not safe.' };
  try {
    const existing = await fsp.lstat(dest);
    if (existing.isSymbolicLink())
      return { ok: false, error: 'A symbolic link named ' + fileName + ' already exists in your fonts directory. FontForge will not replace it. Remove it manually if it is safe to do so.' };
    if (!existing.isFile())
      return { ok: false, error: 'Something named ' + fileName + ' already exists and is not a regular file.' };
    if (!o.confirmOverwrite)
      return { ok: false, needsConfirm: true, fileName, dest,
        error: fileName + ' already exists in your fonts directory.' };
  } catch (err) {
    if (err.code !== 'ENOENT') return { ok: false, error: 'Cannot inspect the destination file.' };
  }

  // Copy to a temporary name in the same directory, then rename, so a
  // cancelled or failed copy never leaves a partial font behind.
  const tmp = path.join(dir, '.fontforge-' + process.pid + '-' + crypto.randomBytes(8).toString('hex') + '.tmp');
  try {
    await fsp.copyFile(srcPath, tmp, fs.constants.COPYFILE_EXCL);
    await fsp.chmod(tmp, 0o644);
    const copied = await fsp.lstat(tmp);
    if (copied.size !== st.size) throw new Error('copy size mismatch');
    /* Read-back verification over ALL bytes (SHA-256 of source and copy),
       not a size check or a first-bytes sample. */
    const [srcHash, tmpHash] = await Promise.all([hashFile(srcPath), hashFile(tmp)]);
    if (srcHash !== tmpHash) throw new Error('copy hash mismatch');
    await fsp.rename(tmp, dest);
  } catch {
    try { await fsp.unlink(tmp); } catch {}
    return { ok: false, error: 'The font could not be copied into your fonts directory. Nothing was installed.' };
  }
  const cache = o.skipCache ? { ok: true } : await refreshCache(o);
  return { ok: true, fileName, dest, format: magic.format, sizeBytes: st.size,
    cacheWarning: cache.ok ? null : cache.warning };
}

async function removeFont(file, opts) {
  if (mutating) return { ok: false, error: 'Another font change is in progress. Wait for it to finish.' };
  mutating = true;
  try { return await removeFontInner(file, opts); }
  finally { mutating = false; }
}
async function removeFontInner(file, opts) {
  const o = opts || {};
  const home = o.home || os.homedir();
  if (typeof file !== 'string' || !path.isAbsolute(file))
    return { ok: false, error: 'Select a user-installed font to remove.' };
  const dirs = core.userFontDirs(home);
  const parentDir = dirs.find(d => core.isPathInside(file, d));
  if (!parentDir)
    return { ok: false, error: 'FontForge removes only fonts inside your own fonts directories (' +
      dirs.join(' and ') + '). System fonts are never removed.' };
  if (o.confirmName !== path.basename(file))
    return { ok: false, error: 'Type the exact file name to confirm removal.' };
  let st;
  try { st = await fsp.lstat(file); }
  catch { return { ok: false, error: 'That font file no longer exists. Press Refresh.' }; }
  if (st.isSymbolicLink())
    return { ok: false, error: 'That entry is a symbolic link. FontForge will not follow or remove it.' };
  if (!st.isFile()) return { ok: false, error: 'That entry is not a regular file.' };
  // Real-path containment, so a symlinked parent cannot redirect removal.
  try {
    const realFile = await fsp.realpath(file);
    const realDir = await fsp.realpath(parentDir);
    if (!core.isPathInside(realFile, realDir))
      return { ok: false, error: 'The real location of that file is outside your fonts directory. Nothing was removed.' };
  } catch { return { ok: false, error: 'The file location could not be verified. Nothing was removed.' }; }
  try { await fsp.unlink(file); }
  catch { return { ok: false, error: 'The font file could not be removed.' }; }
  const stillThere = await fsp.lstat(file).then(() => true, () => false);
  if (stillThere) return { ok: false, error: 'The font file is still present after removal. Press Refresh and check it manually.' };
  const cache = o.skipCache ? { ok: true } : await refreshCache(o);
  return { ok: true, file, cacheWarning: cache.ok ? null : cache.warning };
}

async function hashFile(file) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

module.exports = { listFonts, installFont, removeFont, refreshCache, runCommand,
  runProcess, killProcessGroup, resolveBin,
  cancelJob, killAllChildren, activeChildren, FC_LIST_FORMAT };
