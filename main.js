'use strict';
/* FontForge main process by A.R.J. Least-privilege IPC, no shell,
   sandboxed renderer, tracked child processes killed on quit. */
const { app, BrowserWindow, ipcMain, shell, dialog } = require('electron');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const core = require('./core');
const engine = require('./engine');

let win = null;
let settings = core.validateSettings(null);
const pendingInstalls = new Map(); // id -> { srcPath, expiresAt }

function settingsPath() { return path.join(app.getPath('userData'), 'settings.json'); }
async function loadSettings() {
  try { settings = core.validateSettings(JSON.parse(await fsp.readFile(settingsPath(), 'utf8'))); }
  catch { settings = core.validateSettings(null); }
  return settings;
}
async function saveSettings(next) {
  settings = core.validateSettings(next);
  await fsp.mkdir(path.dirname(settingsPath()), { recursive: true });
  const tmp = settingsPath() + '.tmp-' + process.pid + '-' + Math.random().toString(36).slice(2, 10); // unique: concurrent saves never overwrite each other
  await fsp.writeFile(tmp, JSON.stringify(settings, null, 2), { mode: 0o600 });
  await fsp.rename(tmp, settingsPath());
  return settings;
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
    if (engine.activeChildren() > 0)
      return { running: true, detail: 'A font operation is still running (install, removal, cache refresh, or list refresh) and will be stopped.' };
    if (pendingInstalls.size > 0)
      return { dirty: true, detail: 'A font install is waiting for your replace confirmation; exiting cancels it and keeps the existing font.' };
    return null;
  };
const arjCleanupBeforeExit = () => { pendingInstalls.clear(); engine.killAllChildren(); };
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
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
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
    ipcMain.handle('ff:list', (_e, input) => {
      const jobId = core.validateJobId(input) || undefined;
      return engine.listFonts({ jobId, favorites: settings.favorites });
    });
    ipcMain.handle('ff:settings-get', () => settings);
    ipcMain.handle('ff:settings-set', (_e, input) => saveSettings(input));
    ipcMain.handle('ff:install', async () => {
      const { canceled, filePaths } = await dialog.showOpenDialog(win, {
        title: 'Install a font for your user account',
        properties: ['openFile'],
        filters: [{ name: 'Font files', extensions: ['ttf', 'otf', 'woff2'] }],
      });
      if (canceled || !filePaths.length) return { ok: false, canceled: true };
      const srcPath = filePaths[0];
      const result = await engine.installFont(srcPath, {});
      if (result.needsConfirm) {
        // The source path stays in the main process; the renderer only
        // receives an opaque, short-lived confirmation id.
        const id = 'install-' + Date.now().toString(36) + '-' +
          Math.random().toString(36).slice(2, 10);
        pendingInstalls.set(id, { srcPath, expiresAt: Date.now() + 5 * 60 * 1000 });
        return { ok: false, needsConfirm: true, confirmId: id,
          fileName: result.fileName, error: result.error };
      }
      return result;
    });
    ipcMain.handle('ff:install-confirm', async (_e, input) => {
      const id = input && typeof input.id === 'string' ? input.id : '';
      const pending = pendingInstalls.get(id);
      pendingInstalls.delete(id);
      if (!pending || pending.expiresAt < Date.now())
        return { ok: false, error: 'That install confirmation has expired. Choose the font file again.' };
      return engine.installFont(pending.srcPath, { confirmOverwrite: true });
    });
    ipcMain.handle('ff:remove', (_e, input) => {
      const file = input && typeof input.file === 'string' ? input.file : '';
      const confirmName = input && typeof input.confirmName === 'string' ? input.confirmName : '';
      return engine.removeFont(file, { confirmName });
    });
    ipcMain.handle('ff:export', async (_e, input) => {
      const kind = input && input.kind;
      if (!['json', 'text'].includes(kind)) return { ok: false, error: 'Invalid export type.' };
      // The list is generated in the main process from fresh system data,
      // never from renderer-supplied content.
      const listed = await engine.listFonts({ favorites: settings.favorites });
      if (!listed.ok) return { ok: false, error: listed.error };
      const { canceled, filePath } = await dialog.showSaveDialog(win, {
        title: 'Export FontForge font list',
        defaultPath: kind === 'json' ? 'fontforge-fonts.json' : 'fontforge-fonts.txt',
        filters: [{ name: kind === 'json' ? 'JSON' : 'Text', extensions: [kind === 'json' ? 'json' : 'txt'] }],
      });
      if (canceled || !filePath) return { ok: false, canceled: true };
      const meta = { exportedAt: new Date().toISOString(), favorites: settings.favorites };
      const body = kind === 'json'
        ? JSON.stringify(core.buildExportJson(listed.fonts, meta), null, 2) + '\n'
        : core.buildExportText(listed.fonts, meta);
      await fsp.writeFile(filePath, body, 'utf8');
      return { ok: true, filePath, count: listed.fonts.length };
    });
    ipcMain.handle('ff:cancel', (_e, input) => {
      const jobId = core.validateJobId(input);
      return { ok: jobId ? engine.cancelJob(jobId) : false };
    });
    ipcMain.handle('ff:open-github', () => shell.openExternal('https://github.com/ARJ-CODEX'));
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
}
app.on('before-quit', () => engine.killAllChildren());
app.on('window-all-closed', () => {
  engine.killAllChildren();
  if (process.platform !== 'darwin') app.quit();
});
