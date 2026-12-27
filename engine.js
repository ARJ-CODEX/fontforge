'use strict';
/* FontForge engine by A.R.J. Runs only fixed fontconfig commands with
   argument arrays (execFile, never a shell), validates every path, and
   tracks child processes so none survive quit or cancellation. */
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { StringDecoder } = require('string_decoder');
const core = require('./core');

const FC_LIST_FORMAT = '%{file}\t%{family}\t%{style}\t%{fontformat}\t%{fullname}\n';
const children = new Map(); // jobId -> ChildProcess
/* Every spawned child is tracked, jobId or not: fc-query/fc-cache
   during install/remove have no jobId, and tracking only jobId
   children let quit cleanup miss them entirely, orphaning a
   detached fc-cache after the app exited. */
const allChildren = new Set();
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
    /* UTF-8 chunk-boundary safety: pipe chunks split multi-byte
       characters; per-chunk String(d) corrupts them into U+FFFD
       (family names, paths). Accumulate through StringDecoders and
       flush at settle; count bytes, not chars, for the caps. */
    const outDecoder = new StringDecoder('utf8');
    const errDecoder = new StringDecoder('utf8');
    let out = '', err = '', outBytes = 0, errBytes = 0;
    let done = false, timedOut = false;
    let exitCode = null, exitSignal = null, spawnError = null;
    let child = null;
    const timers = [];
    const later = (ms, fn) => { const t = setTimeout(fn, ms); timers.push(t); return t; };
    function settle() {
      if (done) return; done = true;
      out += outDecoder.end();
      err += errDecoder.end();
      for (const t of timers) clearTimeout(t);
      if (child) {
        try { if (child.stdout) child.stdout.destroy(); } catch {}
        try { if (child.stderr) child.stderr.destroy(); } catch {}
      }
      if (opts.onSettle && child) { try { opts.onSettle(child); } catch {} }
      resolve({ code: spawnError ? -1 : (exitCode == null ? -1 : exitCode),
        signal: exitSignal, out, err: spawnError || err, timedOut,
        cancelled: !!(child && child.__arjCancelled),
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
      else if (outBytes < maxBuffer) { out += outDecoder.write(d); outBytes += d.length; }
      if (!opts.onStdout && outBytes >= maxBuffer && !settle.maxBufferExceeded) {
        settle.maxBufferExceeded = true;
        killProcessGroup(child, 'SIGTERM');
        later(500, () => killProcessGroup(child, 'SIGKILL'));
        later(1200, settle);
      }
    });
    if (child.stderr) child.stderr.on('data', d => {
      const text = errDecoder.write(d);
      if (errBytes < 400_000) { err += text; errBytes += d.length; }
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

/* Resolve a tool name only through trusted directories: absolute,
   root-owned, and not group/other-writable, with a root-owned,
   non-writable executable. A user-writable PATH entry (~/bin, /tmp)
   must never hijack fc-list/fc-cache/fc-query. An explicit absolute
   path (tests inject fake binaries; the renderer cannot) is used as
   given. */
function isTrustedDir(dir) {
  try {
    const st = fs.statSync(dir);
    return st.isDirectory() && st.uid === 0 && (st.mode & 0o022) === 0;
  } catch { return false; }
}
function resolveBin(bin) {
  if (typeof bin !== 'string' || !bin) return null;
  if (bin.includes('/')) return path.isAbsolute(bin) ? bin : null;
  // Fixed search list only: ambient PATH is never consulted, so a
  // user-writable entry cannot hijack the tool even when the app runs
  // as root (where a /tmp directory would pass an ownership check).
  const dirs = ['/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin',
    '/run/current-system/sw/bin', '/snap/bin'];
  for (const dir of dirs) {
    if (!isTrustedDir(dir)) continue;
    const candidate = path.join(dir, bin);
    try {
      const st = fs.statSync(candidate);
      if (!st.isFile() || st.uid !== 0 || (st.mode & 0o022) !== 0) continue;
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {}
  }
  return null;
}
/* Child environment: strip dynamic-loader and runtime injection
   variables and pin a fixed trusted PATH, so a polluted parent
   environment cannot redirect fontconfig tools or their helpers.
   HOME/XDG/locale/fontconfig settings pass through. */
const FIXED_PATH = '/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin';
function sanitizeEnv(env) {
  const out = {};
  for (const [key, value] of Object.entries(env || process.env)) {
    if (/^(LD_|DYLD_|_RLD|NODE_OPTIONS|ELECTRON_RUN_AS_NODE|PYTHONPATH|PYTHONHOME|PERL5LIB|RUBYLIB)/.test(key))
      continue;
    out[key] = value;
  }
  out.PATH = FIXED_PATH;
  return out;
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
    timeoutMs, maxBuffer: maxBytes, env: sanitizeEnv(o.env),
    onSpawn: child => {
      allChildren.add(child);
      if (o.jobId) children.set(o.jobId, child);
    },
    onSettle: child => {
      allChildren.delete(child);
      if (o.jobId && children.get(o.jobId) === child) children.delete(o.jobId);
    },
  }).then(r => {
    if (r.cancelled) {
      return { ok: false, code: 'CANCELLED', error: 'The operation was cancelled.' };
    }
    if (r.timedOut) {
      return { ok: false, code: 'TIMEOUT', error: bin + ' timed out and was stopped.' };
    }
    if (r.signal) {
      return { ok: false, code: 'FAILED',
        error: bin + ' stopped abnormally (' + r.signal + ').' };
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
  child.__arjCancelled = true;
  killProcessGroup(child, 'SIGTERM');
  // Escalate only while this child is still running: a blind delayed
  // group-kill could hit a recycled pid, and the timer must not keep
  // the main process alive.
  const t = setTimeout(() => {
    if (child.exitCode == null && !child.__arjExited) killProcessGroup(child, 'SIGKILL');
  }, 1500);
  if (t.unref) t.unref();
  return true;
}
function isMutating() { return mutating; }
function xdgDataHomeOf(o) {
  const env = (o && o.env) || process.env;
  return env && typeof env.XDG_DATA_HOME === 'string' ? env.XDG_DATA_HOME : '';
}
/* A killed install can leave its .fontforge-*.tmp copy behind; sweep
   stale temp files (regular files only, never symlinks) from the user
   font dirs so they do not accumulate or confuse fontconfig. */
async function cleanupStaleTmp(home, xdgDataHome) {
  for (const dir of core.userFontDirs(home, xdgDataHome)) {
    let names;
    try { names = await fsp.readdir(dir); } catch { continue; }
    for (const name of names) {
      if (!/^\.fontforge-[A-Za-z0-9-]+\.tmp$/.test(name)) continue;
      const file = path.join(dir, name);
      try {
        const st = await fsp.lstat(file);
        if (st.isFile() && !st.isSymbolicLink()) await fsp.unlink(file);
      } catch {}
    }
  }
}
/* Bounded quit cleanup: group SIGTERM, wait, group SIGKILL survivors.
   Tracking records are kept until each child settles, so a quit that
   starts during cleanup still sees the running children instead of
   exiting immediately and orphaning a SIGTERM-ignoring child. */
async function killAllChildren() {
  await killGroupsAndWait([...allChildren]);
}
function activeChildren() { return allChildren.size; }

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
  const meta = core.parseFcListMeta(result.stdout, home, xdgDataHomeOf(o));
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
    duplicates: core.duplicateGroups(fonts),
    userFontDir: core.primaryUserFontDir(home, xdgDataHomeOf(o)) };
}

async function refreshCache(opts) {
  const o = opts || {};
  const home = o.home || os.homedir();
  // Refresh the directory that actually changed: removing from ~/.fonts
  // must not leave a stale cache because only the primary dir was scanned.
  const dirs = core.userFontDirs(home, xdgDataHomeOf(o));
  const dir = o.cacheDir && dirs.includes(o.cacheDir) ? o.cacheDir : dirs[0];
  const result = await runCommand(o.fcCacheBin || 'fc-cache', ['-f', '--', dir],
    { env: o.env, jobId: o.jobId, timeoutMs: 120000, maxBytes: 4 * 1024 * 1024 });
  if (!result.ok) {
    return { ok: false, warning: result.code === 'ENOENT'
      ? 'fc-cache was not found, so the font cache was not refreshed. The font file is in place; applications may need a restart or a fontconfig install to see it.'
      : 'fc-cache did not complete: ' + result.error };
  }
  return { ok: true };
}

/* Reject when any component below the trusted root is a symlink, so an
   install can never be redirected outside the fonts directory. The
   trusted root itself may be a symlink when the user explicitly set
   XDG_DATA_HOME to one (fresh3 finding E: every install was refused);
   fontconfig follows it too. Components below it (fonts/) may not. */
async function assertNoSymlinkComponents(home, dir, trustedRoot) {
  const root = trustedRoot && path.isAbsolute(trustedRoot) ? trustedRoot : home;
  const rel = path.relative(root, dir);
  if (rel.startsWith('..' + path.sep) || rel === '..' || path.isAbsolute(rel))
    return { ok: false, error: 'Refusing to use ' + dir + ' because it is outside ' + root + '.' };
  // The root must exist as (or resolve to) a directory, or not exist yet.
  try {
    const st = await fsp.stat(root);
    if (!st.isDirectory())
      return { ok: false, error: root + ' exists and is not a directory.' };
  } catch (err) {
    if (err.code !== 'ENOENT') return { ok: false, error: 'Cannot inspect ' + root + '.' };
    return { ok: true };
  }
  let current = root;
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
function trustedRootFor(home, dir, xdgDataHome) {
  const xdg = typeof xdgDataHome === 'string' && path.isAbsolute(xdgDataHome)
    ? xdgDataHome : '';
  return xdg && (dir === path.join(xdg, 'fonts')) ? xdg : home;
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
    return { ok: false, error: 'Only ' + core.FONT_FORMATS_LABEL + ' font files can be installed.' };
  const fileName = core.sanitizeFontFilename(path.basename(srcPath));
  if (!fileName)
    return { ok: false, error: 'The file name cannot be made safe for the fonts directory. Rename the file using letters, numbers, dots, dashes, or underscores, then try again.' };
  // Magic bytes from the real file, not the name. O_NOFOLLOW so a
  // source swapped for a symlink after the lstat check is refused
  // instead of followed.
  let head;
  try {
    const handle = await fsp.open(srcPath,
      fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) |
      (fs.constants.O_NONBLOCK || 0));
    try {
      const buf = Buffer.alloc(64);
      const { bytesRead } = await handle.read(buf, 0, 64, 0);
      head = buf.subarray(0, bytesRead);
    } finally { await handle.close(); }
  } catch { return { ok: false, error: 'The chosen file could not be read.' }; }
  const magic = core.validateFontMagic(head, ext);
  if (!magic.ok) return magic;
  /* Pin the exact source bytes BEFORE validation and re-verify after
     it. Hashing only after fc-query left a window where the file
     could be swapped for same-size garbage during validation: the
     garbage then hashed, copied and reported as the validated
     family, yet never appears in fc-list (false success). The hash
     is bounded and no-follow, and must match the lstat identity. */
  let pinned;
  try { pinned = await hashFileCapped(srcPath, core.MAX_FONT_BYTES); }
  catch { return { ok: false, error: 'The chosen file could not be read.' }; }
  if (pinned.dev !== st.dev || pinned.ino !== st.ino || pinned.size !== st.size)
    return { ok: false, error: 'The chosen font file changed while it was being checked. Choose it again.' };
  const sourceHash = pinned.hash;
  if (o.expectedSourceHash && o.expectedSourceHash !== sourceHash)
    return { ok: false, error: 'The chosen font file changed since you confirmed. Choose it again to review the replacement.' };
  /* Magic bytes alone install garbage: a file with a TrueType header
     and random tables copies "successfully" yet never appears in
     fc-list. Require fontconfig itself to parse a family from the
     file before anything is copied. The parser runs in a tracked,
     timed-out child process, never in-process. */
  const query = await runCommand(o.fcQueryBin || 'fc-query',
    ['--format=%{family}\n', '--', srcPath],
    { env: o.env, timeoutMs: 30000, maxBytes: 1024 * 1024 });
  if (!query.ok || !String(query.stdout || '').trim())
    return { ok: false, error: query.code === 'ENOENT'
      ? 'fc-query was not found. FontForge needs fontconfig to validate fonts before installing them.'
      : 'fontconfig could not read a font family from that file, so it was not installed. The file may be corrupt or not a real font.' };
  const family = core.cleanText(String(query.stdout).split('\n')[0].split(',')[0], 120);
  // The validated bytes must still be the pinned bytes.
  let rechecked;
  try { rechecked = await hashFileCapped(srcPath, core.MAX_FONT_BYTES); }
  catch { return { ok: false, error: 'The chosen font file changed while it was being validated. Choose it again.' }; }
  if (rechecked.hash !== sourceHash || rechecked.ino !== st.ino || rechecked.dev !== st.dev)
    return { ok: false, error: 'The chosen font file changed while it was being validated. Choose it again.' };

  await cleanupStaleTmp(home, xdgDataHomeOf(o));
  const dir = core.primaryUserFontDir(home, xdgDataHomeOf(o));
  const linkCheck = await assertNoSymlinkComponents(home, dir,
    trustedRootFor(home, dir, xdgDataHomeOf(o)));
  if (!linkCheck.ok) return linkCheck;
  await fsp.mkdir(dir, { recursive: true });
  const afterMkdir = await assertNoSymlinkComponents(home, dir,
    trustedRootFor(home, dir, xdgDataHomeOf(o)));
  if (!afterMkdir.ok) return afterMkdir;

  const dest = path.join(dir, fileName);
  if (!core.isPathInside(dest, dir))
    return { ok: false, error: 'The destination file name is not safe.' };
  /* Pin the destination identity too, not just the source: if the
     existing file is replaced between the replace confirmation and
     execution, the new file was never reviewed and must not be
     silently overwritten. */
  let destIdentity = null;
  try {
    const existing = await fsp.lstat(dest);
    if (existing.isSymbolicLink())
      return { ok: false, error: 'A symbolic link named ' + fileName + ' already exists in your fonts directory. FontForge will not replace it. Remove it manually if it is safe to do so.' };
    if (!existing.isFile())
      return { ok: false, error: 'Something named ' + fileName + ' already exists and is not a regular file.' };
    destIdentity = fileIdentity(existing);
    if (o.expectedDestIdentity && !sameIdentity(destIdentity, o.expectedDestIdentity))
      return { ok: false, error: 'The existing font changed since you confirmed. Choose the font file again to review the replacement.' };
    if (!o.confirmOverwrite)
      return { ok: false, needsConfirm: true, fileName, dest, sourceHash, family,
        destIdentity,
        error: fileName + ' already exists in your fonts directory.' };
  } catch (err) {
    if (err.code !== 'ENOENT') return { ok: false, error: 'Cannot inspect the destination file.' };
    if (o.expectedDestIdentity)
      return { ok: false, error: 'The existing font changed since you confirmed. Choose the font file again to review the replacement.' };
  }

  // Copy to a temporary name in the same directory, then rename, so a
  // cancelled or failed copy never leaves a partial font behind.
  const tmp = path.join(dir, '.fontforge-' + process.pid + '-' + crypto.randomBytes(8).toString('hex') + '.tmp');
  try {
    /* Bounded streaming copy from a no-follow descriptor pinned to
       the checked identity, hashing as it goes. copyFile by path
       would follow a swapped symlink (e.g. to /dev/zero) and fill
       the disk before any size/hash check could run. Exactly the
       pinned byte count is copied and verified. */
    const srcHandle = await fsp.open(srcPath,
      fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) |
      (fs.constants.O_NONBLOCK || 0));
    try {
      const srcNow = await srcHandle.stat();
      if (!srcNow.isFile() || srcNow.dev !== st.dev || srcNow.ino !== st.ino ||
          srcNow.size !== st.size)
        throw new Error('source changed');
      const tmpHandle = await fsp.open(tmp, 'wx', 0o644);
      try {
        const hash = crypto.createHash('sha256');
        const buf = Buffer.alloc(1024 * 1024);
        let total = 0, position = 0;
        while (total < st.size) {
          const { bytesRead } = await srcHandle.read(buf, 0,
            Math.min(buf.length, st.size - total), position);
          if (!bytesRead) throw new Error('source shrank during copy');
          hash.update(buf.subarray(0, bytesRead));
          let written = 0;
          while (written < bytesRead) {
            const { bytesWritten } = await tmpHandle.write(
              buf, written, bytesRead - written, total + written);
            if (!bytesWritten) throw new Error('copy write stalled');
            written += bytesWritten;
          }
          total += bytesRead; position += bytesRead;
        }
        if (hash.digest('hex') !== sourceHash)
          throw new Error('copy hash mismatch');
        await tmpHandle.sync();
      } finally { await tmpHandle.close(); }
    } finally { await srcHandle.close(); }
    const copied = await fsp.lstat(tmp);
    if (copied.size !== st.size || copied.isSymbolicLink())
      throw new Error('copy size mismatch');
    /* Re-pin immediately before the destructive rename: the fonts
       directory must not have become a symlink, and a destination that
       appeared (or became a symlink) since the confirmation check must
       not be silently overwritten or replaced. */
    const relink = await assertNoSymlinkComponents(home, dir,
    trustedRootFor(home, dir, xdgDataHomeOf(o)));
    if (!relink.ok) throw new Error('fonts directory changed');
    try {
      const now = await fsp.lstat(dest);
      if (now.isSymbolicLink() || !now.isFile()) throw new Error('destination changed');
      if (!destIdentity) throw new Error('destination appeared');
      if (!sameIdentity(fileIdentity(now), destIdentity))
        throw new Error('destination changed');
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
      if (destIdentity) throw new Error('destination vanished');
    }
    await fsp.rename(tmp, dest);
    await syncDir(dir);
  } catch {
    try { await fsp.unlink(tmp); } catch {}
    return { ok: false, error: 'The font could not be copied into your fonts directory. Nothing was installed.' };
  }
  const cache = o.skipCache ? { ok: true } : await refreshCache(o);
  return { ok: true, fileName, dest, format: magic.format, family, sizeBytes: st.size,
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
  const dirs = core.userFontDirs(home, xdgDataHomeOf(o));
  const parentDir = dirs.find(d => core.isPathInside(file, d));
  if (!parentDir)
    return { ok: false, error: 'FontForge removes only fonts inside your own fonts directories (' +
      dirs.join(' and ') + '). System fonts are never removed.' };
  if (o.confirmName !== path.basename(file))
    return { ok: false, error: 'Type the exact file name to confirm removal.' };
  if (!core.isRemovableFontFilename(path.basename(file)))
    return { ok: false, error: 'FontForge removes only font files. That file does not have a font file extension, so nothing was removed.' };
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
  /* Re-pin identity and containment immediately before unlink, so a
     parent-directory symlink swap or file replacement since the first
     check cannot redirect deletion to a different file. */
  try {
    const again = await fsp.lstat(file);
    if (again.isSymbolicLink() || !again.isFile() ||
        again.ino !== st.ino || again.dev !== st.dev ||
        again.size !== st.size || again.mtimeMs !== st.mtimeMs)
      return { ok: false, error: 'That font file changed since it was listed. Press Refresh and try again. Nothing was removed.' };
    const realFile = await fsp.realpath(file);
    const realDir = await fsp.realpath(parentDir);
    if (!core.isPathInside(realFile, realDir))
      return { ok: false, error: 'The real location of that file is outside your fonts directory. Nothing was removed.' };
  } catch { return { ok: false, error: 'The file location could not be verified. Nothing was removed.' }; }
  try { await fsp.unlink(file); }
  catch { return { ok: false, error: 'The font file could not be removed.' }; }
  const stillThere = await fsp.lstat(file).then(() => true, () => false);
  if (stillThere) return { ok: false, error: 'The font file is still present after removal. Press Refresh and check it manually.' };
  await syncDir(path.dirname(file));
  const cache = o.skipCache ? { ok: true } : await refreshCache({ ...o, cacheDir: parentDir });
  return { ok: true, file, cacheWarning: cache.ok ? null : cache.warning };
}

async function syncDir(dir) {
  try {
    const handle = await fsp.open(dir, 'r');
    try { await handle.sync(); } finally { await handle.close(); }
  } catch { /* durability is best-effort on filesystems without dir sync */ }
}

/* Bounded, no-follow hashing. A source swapped for a symlink to
   /dev/zero (or a FIFO, or a huge file) between the lstat check and
   the hash must not stream forever or exhaust memory/disk: open with
   O_NOFOLLOW|O_NONBLOCK, require a regular file within the cap, and
   count every byte read. Returns identity with the hash. */
async function hashFileCapped(file, maxBytes) {
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) |
    (fs.constants.O_NONBLOCK || 0);
  const handle = await fsp.open(file, flags);
  try {
    const st = await handle.stat();
    if (!st.isFile()) throw new Error('not a regular file');
    if (st.size > maxBytes) throw new Error('file too large');
    const hash = crypto.createHash('sha256');
    const buf = Buffer.alloc(1024 * 1024);
    let total = 0, position = 0;
    for (;;) {
      const { bytesRead } = await handle.read(buf, 0, buf.length, position);
      if (!bytesRead) break;
      total += bytesRead; position += bytesRead;
      if (total > maxBytes) throw new Error('file too large');
      hash.update(buf.subarray(0, bytesRead));
    }
    if (total !== st.size) throw new Error('file changed while reading');
    return { hash: hash.digest('hex'), size: st.size, dev: st.dev, ino: st.ino };
  } finally { await handle.close(); }
}

/* Bounded whole-file read for settings/export verification. The path
   may be swapped after a size check, so the cap is enforced on the
   opened file and on the bytes actually read; devices and FIFOs are
   refused instead of streaming forever. Symlinks to a regular file
   are followed (settings may legitimately be linked). */
async function readFileCapped(file, maxBytes) {
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0);
  const handle = await fsp.open(file, flags);
  try {
    const st = await handle.stat();
    if (!st.isFile()) throw new Error('not a regular file');
    if (st.size > maxBytes) throw new Error('file too large');
    const chunks = [];
    const buf = Buffer.alloc(256 * 1024);
    let total = 0, position = 0;
    for (;;) {
      const { bytesRead } = await handle.read(buf, 0, buf.length, position);
      if (!bytesRead) break;
      total += bytesRead; position += bytesRead;
      if (total > maxBytes) throw new Error('file too large');
      chunks.push(Buffer.from(buf.subarray(0, bytesRead)));
    }
    return Buffer.concat(chunks, total);
  } finally { await handle.close(); }
}

function fileIdentity(st) {
  return st ? { dev: st.dev, ino: st.ino, size: st.size, mtimeMs: st.mtimeMs } : null;
}
function sameIdentity(a, b) {
  return !!a && !!b && a.dev === b.dev && a.ino === b.ino &&
    a.size === b.size && a.mtimeMs === b.mtimeMs;
}

/* Font metadata/license info via fc-query fixed format. Path is
   validated: absolute, font extension, regular file, no symlink. */
async function fontInfo(file, opts) {
  const o = opts || {};
  if (typeof file !== 'string' || !path.isAbsolute(file) || file.length > 4096 ||
      /[\u0000-\u001f\u007f]/.test(file) ||
      !core.isRemovableFontFilename(path.basename(file)))
    return { ok: false, error: 'Select an installed font to inspect.' };
  try {
    const st = await fsp.lstat(file);
    if (!st.isFile() || st.isSymbolicLink())
      return { ok: false, error: 'That font file could not be inspected.' };
  } catch { return { ok: false, error: 'That font file no longer exists. Press Refresh.' }; }
  const fmt = '%{family}\t%{style}\t%{fullname}\t%{fontformat}\t%{fontversion}' +
    '\t%{copyright}\t%{license}\t%{foundry}\t%{variable}\t%{charset}\n';
  const r = await runCommand(o.fcQueryBin || 'fc-query',
    ['--format=' + fmt, '--', file], { env: o.env, timeoutMs: 30000, maxBytes: 4 * 1024 * 1024 });
  if (!r.ok) return { ok: false, error: 'fontconfig could not read metadata for that font.' };
  const faces = String(r.stdout || '').split('\n').filter(Boolean).slice(0, 64).map(line => {
    const p = line.split('\t');
    const clean = (v, n) => core.cleanText(v || '', n);
    return { family: clean(p[0], 120), style: clean(p[1], 80), fullName: clean(p[2], 160),
      format: clean(p[3], 40), version: clean(p[4], 40), copyright: clean(p[5], 300),
      license: clean(p[6], 300), foundry: clean(p[7], 120),
      variable: p[8] === 'True', charsetRanges: clean(p[9], 2000) };
  });
  if (!faces.length) return { ok: false, error: 'fontconfig reported no face in that font.' };
  return { ok: true, faces };
}

module.exports = { listFonts, installFont, removeFont, refreshCache, runCommand,
  runProcess, killProcessGroup, resolveBin, sanitizeEnv, isTrustedDir, syncDir,
  cancelJob, killAllChildren, activeChildren, isMutating, FC_LIST_FORMAT,
  hashFileCapped, readFileCapped, cleanupStaleTmp, xdgDataHomeOf, fontInfo,
  assertNoSymlinkComponents, trustedRootFor };
