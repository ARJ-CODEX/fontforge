'use strict';
/* FontForge main process by A.R.J. Least-privilege IPC, no shell,
   sandboxed renderer, tracked child processes killed on quit. */
const { app, BrowserWindow, ipcMain, shell, dialog, clipboard } = require('electron');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const core = require('./core');
const engine = require('./engine');

let win = null;
let settings = core.validateSettings(null);
const pendingInstalls = new Map(); // id -> { srcPath, expiresAt }

function settingsPath() { return path.join(app.getPath('userData'), 'settings.json'); }
async function loadSettings() {
  try {
    // Bounded read on the opened file: a settings path swapped for a
    // device/FIFO/huge file after a size check must not stream forever.
    const raw = await engine.readFileCapped(settingsPath(), 1024 * 1024);
    settings = core.validateSettings(JSON.parse(raw.toString('utf8')));
  } catch (err) {
    settings = core.validateSettings(null);
    // Preserve a corrupt/oversized settings file instead of silently
    // overwriting it on the next save.
    if (err && err.code !== 'ENOENT') {
      try {
        await fsp.rename(settingsPath(),
          settingsPath() + '.corrupt-' + Date.now().toString(36));
      } catch {}
    }
  }
  return settings;
}
/* Serialized, atomic settings saves with read-back verification:
   concurrent saves (favorite toggle + preview debounce) can never let
   an older snapshot rename over a newer one, and a failed write never
   reports success. */
let settingsQueue = Promise.resolve();
function saveSettings(next) {
  const run = settingsQueue.then(async () => {
    const validated = core.validateSettings(next);
    await fsp.mkdir(path.dirname(settingsPath()), { recursive: true });
    const tmp = settingsPath() + '.tmp-' + process.pid + '-' +
      crypto.randomBytes(8).toString('hex');
    const body = JSON.stringify(validated, null, 2);
    try {
      const handle = await fsp.open(tmp, 'wx', 0o600);
      try { await handle.writeFile(body, 'utf8'); await handle.sync(); }
      finally { await handle.close(); }
      await fsp.rename(tmp, settingsPath());
      await engine.syncDir(path.dirname(settingsPath()));
      const back = core.validateSettings(JSON.parse(
        (await engine.readFileCapped(settingsPath(), 1024 * 1024)).toString('utf8')));
      if (JSON.stringify(back) !== JSON.stringify(validated))
        throw new Error('settings read-back mismatch');
    } catch (err) {
      try { await fsp.unlink(tmp); } catch {}
      throw err;
    }
    settings = validated;
    return settings;
  });
  settingsQueue = run.catch(() => {});
  return run;
}


/* ---------- Back/close law (2026-12-17) ----------
   Closing the window from the root screen always asks Stay/Exit first
   (Stay is the default). Unsaved data or a running operation gets
   stronger wording naming exactly what would be lost or stopped.
   Cleanup (child processes, timers, auto-revert/restore) runs only
   after Exit is confirmed, so a confirmed exit leaves no zombie or
   orphaned processes behind. Internal navigation stays immediate
   unless unsaved data or a running operation is involved. */
let arjAllowClose = false;
let arjClosePromptOpen = false;
const arjMainCloseState = () => {
    for (const [id, pending] of pendingInstalls)
      if (pending.expiresAt < Date.now()) pendingInstalls.delete(id);
    if (engine.activeChildren() > 0 || engine.isMutating())
      return { running: true, detail: 'A font operation is still running (install, removal, cache refresh, or list refresh) and will be stopped.' };
    if (pendingInstalls.size > 0)
      return { dirty: true, detail: 'A font install is waiting for your replace confirmation; exiting cancels it and keeps the existing font.' };
    return null;
  };
/* Awaited by the close guard: returning the promise matters, or the
   window closes and the app quits while group-kill grace is still
   pending, orphaning a SIGTERM-ignoring child. */
const arjCleanupBeforeExit = async () => {
  pendingInstalls.clear();
  await engine.killAllChildren();
};
async function arjRendererCloseState(target) {
  try {
    if (!target || target.isDestroyed() || target.webContents.isDestroyed()) return null;
    return await Promise.race([
      target.webContents.executeJavaScript(
        'window.__arjCloseState ? window.__arjCloseState() : null'),
      new Promise(resolve => setTimeout(() => resolve(null), 1500)),
    ]);
  } catch { return null; }
}
function installCloseGuard(target) {
  target.on('close', event => {
    if (arjAllowClose) return;
    event.preventDefault();
    if (arjClosePromptOpen) return;
    arjClosePromptOpen = true;
    void (async () => {
      try {
        const states = [await arjRendererCloseState(target)];
        try { states.push(arjMainCloseState ? arjMainCloseState() : null); } catch {}
        const details = [];
        let dirty = false;
        let running = false;
        for (const state of states) {
          if (!state || typeof state !== 'object') continue;
          if (state.dirty) dirty = true;
          if (state.running) running = true;
          if (typeof state.detail === 'string' && state.detail.trim() &&
              !details.includes(state.detail.trim())) details.push(state.detail.trim());
        }
        const atRisk = dirty || running || details.length > 0;
        const { response } = await dialog.showMessageBox(target, {
          type: atRisk ? 'warning' : 'question',
          title: 'Exit FontForge?',
          message: atRisk
            ? 'Exit FontForge and discard or stop what is in progress?'
            : 'Exit FontForge?',
          detail: details.length ? details.join('\n\n')
            : 'Choose Stay to keep using FontForge, or Exit to close it.',
          buttons: ['Stay', 'Exit'],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
        });
        if (response !== 1) return;
        try { await arjCleanupBeforeExit(); } catch {}
        arjAllowClose = true;
        if (!target.isDestroyed()) target.close();
      } finally {
        arjClosePromptOpen = false;
      }
    })();
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1220, height: 840, minWidth: 380, minHeight: 560,
    backgroundColor: '#0a0a0c', title: 'FontForge',
    icon: path.join(__dirname, 'icon-512.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.removeMenu();
  win.loadFile(path.join(__dirname, 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (['https://github.com/ARJ-CODEX', 'https://arj-apps.pages.dev',
      'https://arj-donate.pages.dev'].includes(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.on('will-attach-webview', e => e.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_wc, _perm, callback) => callback(false));
  win.on('closed', () => { win = null; });
  installCloseGuard(win);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
else {
  app.on('second-instance', () => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
  app.whenReady().then(async () => {
    await loadSettings();
    /* IPC sender guard: only the main window's main frame may use the
       bridge. Any other frame/webContents is refused. */
    const handle = (channel, fn) => ipcMain.handle(channel, (event, input) => {
      if (!win || win.isDestroyed() || event.sender !== win.webContents ||
          event.senderFrame !== win.webContents.mainFrame)
        throw new Error('Untrusted IPC sender.');
      return fn(input);
    });
    handle('ff:list', input => {
      const jobId = core.validateJobId(input) || undefined;
      return engine.listFonts({ jobId, favorites: settings.favorites });
    });
    handle('ff:settings-get', () => settings);
    handle('ff:settings-set', input => saveSettings(input));
    handle('ff:install', async () => {
      if (!win || win.isDestroyed()) return { ok: false, error: 'The window is closed.' };
      const { canceled, filePaths } = await dialog.showOpenDialog(win, {
        title: 'Install a font for your user account',
        properties: ['openFile'],
        filters: [{ name: 'Font files', extensions: core.FONT_EXTENSIONS }],
      });
      if (canceled || !filePaths.length) return { ok: false, canceled: true };
      const srcPath = filePaths[0];
      const result = await engine.installFont(srcPath, {});
      if (result.needsConfirm) {
        // The source path stays in the main process; the renderer only
        // receives an opaque, short-lived confirmation id. Only one
        // pending confirmation exists at a time, pinned to the exact
        // source bytes that were reviewed.
        pendingInstalls.clear();
        const id = 'install-' + crypto.randomBytes(16).toString('hex');
        pendingInstalls.set(id, { srcPath, sourceHash: result.sourceHash,
          destIdentity: result.destIdentity,
          expiresAt: Date.now() + 5 * 60 * 1000 });
        return { ok: false, needsConfirm: true, confirmId: id,
          fileName: result.fileName, error: result.error };
      }
      return result;
    });
    handle('ff:install-confirm', async input => {
      const id = input && typeof input.id === 'string' ? input.id : '';
      const pending = pendingInstalls.get(id);
      pendingInstalls.delete(id);
      if (!pending || pending.expiresAt < Date.now())
        return { ok: false, error: 'That install confirmation has expired. Choose the font file again.' };
      return engine.installFont(pending.srcPath,
        { confirmOverwrite: true, expectedSourceHash: pending.sourceHash,
          expectedDestIdentity: pending.destIdentity });
    });
    handle('ff:install-cancel', input => {
      const id = input && typeof input.id === 'string' ? input.id : '';
      return { ok: pendingInstalls.delete(id) };
    });
    handle('ff:remove', input => {
      const file = input && typeof input.file === 'string' ? input.file : '';
      const confirmName = input && typeof input.confirmName === 'string' ? input.confirmName : '';
      return engine.removeFont(file, { confirmName });
    });
    handle('ff:export', async input => {
      const kind = input && input.kind;
      if (!['json', 'text', 'specimen'].includes(kind)) return { ok: false, error: 'Invalid export type.' };
      if (engine.isMutating())
        return { ok: false, error: 'A font change is in progress. Wait for it to finish, then export.' };
      if (!win || win.isDestroyed()) return { ok: false, error: 'The window is closed.' };
      // The list is generated in the main process from fresh system data,
      // never from renderer-supplied content.
      const listed = await engine.listFonts({ favorites: settings.favorites });
      if (!listed.ok) return { ok: false, error: listed.error };
      const { canceled, filePath } = await dialog.showSaveDialog(win, {
        title: 'Export FontForge font list',
        defaultPath: kind === 'json' ? 'fontforge-fonts.json'
          : kind === 'specimen' ? 'fontforge-specimen.html' : 'fontforge-fonts.txt',
        filters: [{ name: kind === 'json' ? 'JSON' : kind === 'specimen' ? 'HTML' : 'Text',
          extensions: [kind === 'json' ? 'json' : kind === 'specimen' ? 'html' : 'txt'] }],
      });
      if (canceled || !filePath) return { ok: false, canceled: true };
      const meta = { exportedAt: new Date().toISOString(), favorites: settings.favorites,
        truncated: listed.truncated, totalFonts: listed.totalFonts };
      const body = kind === 'json'
        ? JSON.stringify(core.buildExportJson(listed.fonts, meta), null, 2) + '\n'
        : kind === 'specimen'
          ? core.buildSpecimenHtml(listed.fonts,
            { ...meta, previewText: settings.previewText })
          : core.buildExportText(listed.fonts, meta);
      /* Atomic export with read-back: write a unique temp file in the
         destination directory, fsync, rename over the chosen path
         (replacing a symlink itself, never following it), then verify
         the bytes on disk. A failed export never truncates the
         previous file or reports false success. */
      const dir = path.dirname(filePath);
      const tmp = path.join(dir, '.fontforge-export-' + process.pid + '-' +
        crypto.randomBytes(8).toString('hex') + '.tmp');
      try {
        const handle = await fsp.open(tmp, 'wx', 0o644);
        try { await handle.writeFile(body, 'utf8'); await handle.sync(); }
        finally { await handle.close(); }
        await fsp.rename(tmp, filePath);
        await engine.syncDir(dir);
        const back = (await engine.readFileCapped(
          filePath, Buffer.byteLength(body, 'utf8'))).toString('utf8');
        if (back !== body) throw new Error('export read-back mismatch');
      } catch {
        try { await fsp.unlink(tmp); } catch {}
        return { ok: false, error: 'The export could not be written to ' + filePath + '.' };
      }
      return { ok: true, filePath, count: listed.fonts.length,
        truncated: listed.truncated, totalFonts: listed.totalFonts };
    });

    handle('ff:install-batch', async () => {
      if (!win || win.isDestroyed()) return { ok: false, error: 'The window is closed.' };
      const { canceled, filePaths } = await dialog.showOpenDialog(win, {
        title: 'Install fonts for your user account',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Font files', extensions: core.FONT_EXTENSIONS }],
      });
      if (canceled || !filePaths.length) return { ok: false, canceled: true };
      // Disclosed cap: at most 200 files per batch; the rest are
      // reported back, never silently dropped.
      const batch = filePaths.slice(0, 200);
      const overCap = filePaths.length - batch.length;
      const installed = [], skipped = [], failed = [];
      for (let i = 0; i < batch.length; i++) {
        const srcPath = batch[i];
        // skipCache: fc-cache runs once after the whole batch, not
        // once per file (SEND-round finding 3).
        const r = await engine.installFont(srcPath, { skipCache: true });
        if (r.ok) installed.push(r.fileName);
        else if (r.needsConfirm) skipped.push(path.basename(srcPath) + ' (already exists; not overwritten)');
        else failed.push(path.basename(srcPath) + ': ' + (r.error || 'failed'));
        if (win && !win.isDestroyed())
          win.webContents.send('ff:batch-progress',
            { done: i + 1, total: batch.length, file: path.basename(srcPath) });
      }
      let cacheWarning = null;
      if (installed.length) {
        const cache = await engine.refreshCache({});
        if (!cache.ok) cacheWarning = cache.warning;
      }
      return { ok: installed.length > 0, installed, skipped, failed,
        total: batch.length, overCap, cacheWarning };
    });
    handle('ff:info', input => engine.fontInfo(
      input && typeof input.file === 'string' ? input.file : ''));
    handle('ff:backup-export', async () => {
      if (!win || win.isDestroyed()) return { ok: false, error: 'The window is closed.' };
      const { canceled, filePath } = await dialog.showSaveDialog(win, {
        title: 'Back up FontForge library settings',
        defaultPath: 'fontforge-library-backup.json',
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (canceled || !filePath) return { ok: false, canceled: true };
      const body = JSON.stringify(
        core.buildBackup(settings, new Date().toISOString()), null, 2) + '\n';
      const dir = path.dirname(filePath);
      const tmp = path.join(dir, '.fontforge-backup-' + process.pid + '-' +
        crypto.randomBytes(8).toString('hex') + '.tmp');
      try {
        const handle2 = await fsp.open(tmp, 'wx', 0o600);
        try { await handle2.writeFile(body, 'utf8'); await handle2.sync(); }
        finally { await handle2.close(); }
        await fsp.rename(tmp, filePath);
        await engine.syncDir(dir);
        const back = (await engine.readFileCapped(filePath,
          Buffer.byteLength(body, 'utf8'))).toString('utf8');
        if (back !== body) throw new Error('backup read-back mismatch');
      } catch {
        try { await fsp.unlink(tmp); } catch {}
        return { ok: false, error: 'The backup could not be written to ' + filePath + '.' };
      }
      return { ok: true, filePath };
    });
    handle('ff:backup-import', async () => {
      if (!win || win.isDestroyed()) return { ok: false, error: 'The window is closed.' };
      const { canceled, filePaths } = await dialog.showOpenDialog(win, {
        title: 'Restore FontForge library settings',
        properties: ['openFile'],
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (canceled || !filePaths.length) return { ok: false, canceled: true };
      let parsed = null;
      try {
        const raw = await engine.readFileCapped(filePaths[0], 1024 * 1024);
        parsed = core.parseBackup(JSON.parse(raw.toString('utf8')));
      } catch {}
      if (!parsed)
        return { ok: false, error: 'That file is not a valid FontForge library backup. Nothing was changed.' };
      const saved = await saveSettings(parsed);
      return { ok: true, settings: saved };
    });
    handle('ff:copy-text', input => {
      // Character-map copy goes through the main-process clipboard:
      // navigator.clipboard in a sandboxed file:// renderer is
      // permission-gated and can silently fail in the packaged app.
      const text = input && typeof input.text === 'string' ? input.text : '';
      if (!text || [...text].length > 16 ||
          /[\u0000-\u001f\u007f]/.test(text))
        return { ok: false, error: 'Nothing to copy.' };
      try {
        clipboard.writeText(text);
        return clipboard.readText() === text
          ? { ok: true } : { ok: false, error: 'Clipboard copy could not be verified.' };
      } catch { return { ok: false, error: 'Clipboard is unavailable.' }; }
    });
    handle('ff:cancel', input => {
      const jobId = core.validateJobId(input);
      return { ok: jobId ? engine.cancelJob(jobId) : false };
    });
    handle('ff:open-github', async () => {
      try { await shell.openExternal('https://github.com/ARJ-CODEX'); return { ok: true }; }
      catch { return { ok: false }; }
    });
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
}
/* Bounded quit cleanup is awaited: SIGTERM, wait, SIGKILL survivors.
   Quitting without waiting could orphan a child that ignores SIGTERM. */
let arjQuitting = false;
app.on('before-quit', event => {
  if (arjQuitting || engine.activeChildren() === 0) return;
  event.preventDefault();
  arjQuitting = true;
  engine.killAllChildren().finally(() => app.quit());
});
/* Abnormal termination signals: kill tracked fontconfig children
   synchronously so a detached fc-cache is not orphaned. */
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    try { engine.killAllChildren(); } catch {}
    app.quit();
  });
}
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
