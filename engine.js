'use strict';
/* FontForge engine by A.R.J. Runs only fixed fontconfig commands with
   argument arrays (execFile, never a shell), validates every path, and
   tracks child processes so none survive quit or cancellation. */
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const core = require('./core');

const FC_LIST_FORMAT = '%{file}\t%{family}\t%{style}\t%{fontformat}\t%{fullname}\n';
const children = new Map(); // jobId -> ChildProcess

function runCommand(bin, args, opts) {
  const o = opts || {};
  const timeoutMs = o.timeoutMs || 30000;
  const maxBytes = o.maxBytes || 32 * 1024 * 1024;
  return new Promise(resolve => {
    let child;
    try {
      child = execFile(bin, args, {
        env: o.env || process.env, timeout: timeoutMs,
        maxBuffer: maxBytes, windowsHide: true,
      }, (error, stdout, stderr) => {
        if (o.jobId) children.delete(o.jobId);
        if (error && error.code === 'ENOENT')
          return resolve({ ok: false, code: 'ENOENT', error: bin + ' was not found on this system.' });
        if (error && (error.killed || error.signal))
          return resolve({ ok: false, code: 'CANCELLED', error: 'The operation was cancelled or timed out.' });
        if (error)
          return resolve({ ok: false, code: 'FAILED',
            error: (String(stderr || '').trim().slice(0, 400)) || (bin + ' failed.') });
        resolve({ ok: true, stdout: String(stdout || '') });
      });
    } catch (err) {
      return resolve({ ok: false, code: 'FAILED', error: String(err && err.message || err) });
    }
    if (o.jobId) children.set(o.jobId, child);
  });
}

function cancelJob(jobId) {
  const child = children.get(jobId);
  if (!child) return false;
  children.delete(jobId);
  try { child.kill('SIGTERM'); } catch { return false; }
  return true;
}
function killAllChildren() {
  for (const child of children.values()) { try { child.kill('SIGTERM'); } catch {} }
  children.clear();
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
      fonts: [], summary: core.summarize([], []), duplicates: [] };
  }
  const fonts = core.parseFcList(result.stdout, home);
  // File sizes via lstat (symlinks are flagged, never silently followed
  // for size of an unrelated target beyond stat of the link itself).
  await Promise.all(fonts.map(async f => {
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
  return { ok: true, fonts, summary: core.summarize(fonts, o.favorites || []),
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
  const o = opts || {};
  const home = o.home || os.homedir();
  if (typeof srcPath !== 'string' || !path.isAbsolute(srcPath))
    return { ok: false, error: 'Choose a font file to install.' };
  let st;
  try { st = await fsp.lstat(srcPath); }
  catch { return { ok: false, error: 'The chosen file could not be read.' }; }
  if (st.isSymbolicLink())
    return { ok: false, error: 'Symbolic links are not installed. Choose the real font file.' };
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
  const tmp = path.join(dir, '.fontforge-' + process.pid + '-' + Date.now() + '.tmp');
  try {
    await fsp.copyFile(srcPath, tmp, fs.constants.COPYFILE_EXCL);
    await fsp.chmod(tmp, 0o644);
    const copied = await fsp.lstat(tmp);
    if (copied.size !== st.size) throw new Error('copy size mismatch');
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
  const cache = o.skipCache ? { ok: true } : await refreshCache(o);
  return { ok: true, file, cacheWarning: cache.ok ? null : cache.warning };
}

module.exports = { listFonts, installFont, removeFont, refreshCache,
  cancelJob, killAllChildren, activeChildren, FC_LIST_FORMAT };
