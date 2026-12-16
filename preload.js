'use strict';
/* AntiZombieForge preload by A.R.J. Narrow, explicit bridge only. */
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('antiZombieForge', {
  scan: () => ipcRenderer.invoke('azf:scan'),
  plan: req => ipcRenderer.invoke('azf:plan', req),
  execute: token => ipcRenderer.invoke('azf:execute', { token }),
  cancel: token => ipcRenderer.invoke('azf:cancel', { token }),
  history: () => ipcRenderer.invoke('azf:history'),
  settingsGet: () => ipcRenderer.invoke('azf:settings-get'),
  settingsSet: s => ipcRenderer.invoke('azf:settings-set', s),
  exportReport: kind => ipcRenderer.invoke('azf:export', { kind }),
  openGithub: () => ipcRenderer.invoke('azf:open-github'),
});
