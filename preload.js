'use strict';
/* FontForge preload by A.R.J. Narrow, explicit bridge only. */
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('fontForge', {
  list: jobId => ipcRenderer.invoke('ff:list', { jobId }),
  install: () => ipcRenderer.invoke('ff:install'),
  installConfirm: id => ipcRenderer.invoke('ff:install-confirm', { id }),
  remove: (file, confirmName) => ipcRenderer.invoke('ff:remove', { file, confirmName }),
  exportList: kind => ipcRenderer.invoke('ff:export', { kind }),
  settingsGet: () => ipcRenderer.invoke('ff:settings-get'),
  settingsSet: s => ipcRenderer.invoke('ff:settings-set', s),
  cancel: jobId => ipcRenderer.invoke('ff:cancel', { jobId }),
  openGithub: () => ipcRenderer.invoke('ff:open-github'),
});
