'use strict';
// The only things the page can do with Electron: update this program, and choose where its data is kept.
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
contextBridge.exposeInMainWorld('zargarSettings', {
  location: () => ipcRenderer.invoke('loc:get'),
  open: () => ipcRenderer.invoke('loc:open'),
  move: () => ipcRenderer.invoke('loc:move'),
  use: () => ipcRenderer.invoke('loc:use'),
  reset: () => ipcRenderer.invoke('loc:reset')
});
