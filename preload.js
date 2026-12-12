'use strict';
// The only thing the page can do with Electron: check / download / install a new version of this program.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('zargarUpdate', {
  info: () => ipcRenderer.invoke('update:info'),
  check: () => ipcRenderer.invoke('update:check'),
  download: () => ipcRenderer.invoke('update:download'),
  install: () => ipcRenderer.invoke('update:install'),
  onStatus: (cb) => {
    const h = (_e, s) => cb(s);
    ipcRenderer.on('update:status', h);
    return () => ipcRenderer.removeListener('update:status', h);
  }
});
