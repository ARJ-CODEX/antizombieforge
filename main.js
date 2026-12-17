'use strict';
/* AntiZombieForge main process by A.R.J. Sandboxed renderer, validated IPC,
   no shell anywhere, single instance, no child processes of its own (so the
   app itself leaves no zombies or orphans), fully offline. */
const { app, BrowserWindow, ipcMain, shell, dialog } = require('electron');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const core = require('./core');
const { Engine } = require('./engine');

let win = null;
let settings = core.validateSettings(null);
const engine = new Engine({ onHistory: history => { saveHistory(history).catch(() => {}); } });

function userFile(name) { return path.join(app.getPath('userData'), name); }
async function readJson(name, fallback) {
  try { return JSON.parse(await fsp.readFile(userFile(name), 'utf8')); }
  catch { return fallback; }
}
async function writeJson(name, value) {
  await fsp.mkdir(path.dirname(userFile(name)), { recursive: true });
  const tmp = userFile(name) + '.tmp-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(16).slice(2);
  try {
    await fsp.writeFile(tmp, JSON.stringify(value, null, 2), { mode: 0o600, flag: 'wx' });
    await fsp.rename(tmp, userFile(name));
  } catch (e) { await fsp.unlink(tmp).catch(() => {}); throw e; }
}
let historyWriteQueue = Promise.resolve();
function saveHistory(history) {
  // Serialize journal writes: concurrent log entries must never race on
  // one tmp file or let an older snapshot overwrite a newer one.
  const snapshot = history.slice(-200);
  // A failed write must not poison the queue: without the catch, every
  // later journal save would silently never run.
  historyWriteQueue = historyWriteQueue.catch(() => {}).then(() => writeJson('history.json', snapshot));
  return historyWriteQueue;
}


/* Export guard: resolve the dialog path and realpath its parent folder,
   so ".." segments or a symlinked folder cannot redirect a report into
   /proc, /sys, or /dev. Legitimate symlinks elsewhere still work. */
async function forbiddenExportPath(filePath) {
  const resolved = path.resolve(String(filePath || ''));
  if (core.isForbiddenSystemPath(resolved)) return true;
  try {
    const realDir = await fsp.realpath(path.dirname(resolved));
    if (core.isForbiddenSystemPath(path.join(realDir, path.basename(resolved)))) return true;
    // The final component may itself be a symlink: realpath it too, so a
    // link into /proc, /sys, or /dev cannot bypass the parent check.
    // A dangling symlink fails realpath and is refused (fail-closed).
    try {
      const lst = await fsp.lstat(resolved);
      if (lst.isSymbolicLink()) {
        return core.isForbiddenSystemPath(await fsp.realpath(resolved));
      }
    } catch (e) { if (!e || e.code !== 'ENOENT') return true; }
    return false;
  } catch { return true; }
}
async function writeExportVerified(filePath, body, mode) {
  if (await forbiddenExportPath(filePath)) {
    return { ok: false, error: 'Refusing to export into a system folder (/proc, /sys, or /dev). Choose a normal folder.' };
  }
  await fsp.writeFile(filePath, body, mode ? { encoding: 'utf8', mode } : 'utf8');
  const back = await fsp.readFile(filePath, 'utf8');
  if (back !== body) return { ok: false, error: 'Export read-back verification failed: the file on disk does not match the report. Nothing was trusted.' };
  return { ok: true, filePath };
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
const arjMainCloseState = null;
const arjCleanupBeforeExit = () => { engine.plans.clear(); };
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
          title: 'Exit AntiZombieForge?',
          message: atRisk
            ? 'Exit AntiZombieForge and discard or stop what is in progress?'
            : 'Exit AntiZombieForge?',
          detail: details.length ? details.join('\n\n')
            : 'Choose Stay to keep using AntiZombieForge, or Exit to close it.',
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
    width: 1240, height: 860, minWidth: 380, minHeight: 560,
    backgroundColor: '#0a0a0c', title: 'AntiZombieForge',
    icon: path.join(__dirname, 'icon-512.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
    },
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
    settings = core.validateSettings(await readJson('settings.json', null));
    const savedHistory = await readJson('history.json', []);
    if (Array.isArray(savedHistory)) {
      engine.history = savedHistory.filter(h => h && typeof h.at === 'string' && typeof h.kind === 'string' && typeof h.detail === 'string').slice(-200);
    }
    engine.logHistory('start', 'AntiZombieForge started.');

    ipcMain.handle('azf:scan', async () => {
      const snap = await engine.scan();
      return snap;
    });
    ipcMain.handle('azf:plan', (_e, input) => engine.createPlan(input));
    ipcMain.handle('azf:execute', (_e, input) => engine.executePlan(input && input.token));
    ipcMain.handle('azf:cancel', (_e, input) => engine.cancelPlan(input && input.token));
    ipcMain.handle('azf:history', () => ({
      items: engine.history.slice(-100).reverse(),
      total: engine.history.length, limit: 100,
      truncated: engine.history.length > 100 || engine.historyDropped > 0,
      dropped: engine.historyDropped,
    }));
    ipcMain.handle('azf:settings-get', () => settings);
    ipcMain.handle('azf:settings-set', async (_e, input) => {
      settings = core.validateSettings(input);
      await writeJson('settings.json', settings);
      return settings;
    });
    ipcMain.handle('azf:export', async (_e, input) => {
      const kind = input && input.kind;
      if (!['json', 'text'].includes(kind)) return { ok: false, error: 'Invalid export type.' };
      // Report is generated in the main process from fresh system data.
      const report = engine.buildReport(await engine.scan());
      const { canceled, filePath } = await dialog.showSaveDialog(win, {
        title: 'Export AntiZombieForge report',
        defaultPath: kind === 'json' ? 'antizombieforge-report.json' : 'antizombieforge-report.txt',
        filters: [{ name: kind === 'json' ? 'JSON' : 'Text', extensions: [kind === 'json' ? 'json' : 'txt'] }],
      });
      if (canceled || !filePath) return { ok: false, canceled: true };
      const body = kind === 'json' ? JSON.stringify(report, null, 2) + '\n' : core.buildReportText(report);
      const written = await writeExportVerified(filePath, body);
      if (written.ok) engine.logHistory('export', 'Report exported as ' + kind + '.');
      return written;
    });
    ipcMain.handle('azf:open-github', () => shell.openExternal('https://github.com/ARJ-CODEX'));

    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
}
app.on('before-quit', () => { engine.plans.clear(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
