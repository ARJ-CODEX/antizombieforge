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
  const tmp = userFile(name) + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  await fsp.rename(tmp, userFile(name));
}
async function saveHistory(history) { await writeJson('history.json', history.slice(-200)); }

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
    ipcMain.handle('azf:history', () => engine.history.slice(-100).reverse());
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
      await fsp.writeFile(filePath, body, 'utf8');
      engine.logHistory('export', 'Report exported as ' + kind + '.');
      return { ok: true, filePath };
    });
    ipcMain.handle('azf:open-github', () => shell.openExternal('https://github.com/ARJ-CODEX'));

    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
}
app.on('before-quit', () => { engine.plans.clear(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
