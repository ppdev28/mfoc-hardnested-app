'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mfoc', {
  getStatus: () => ipcRenderer.invoke('get-status'),
  getKnownKeys: () => ipcRenderer.invoke('get-known-keys'),
  saveKnownKeys: (text) => ipcRenderer.invoke('save-known-keys', text),
  resetKnownKeys: () => ipcRenderer.invoke('reset-known-keys'),
  importKeysFile: () => ipcRenderer.invoke('import-keys-file'),
  pickKeysFile: () => ipcRenderer.invoke('pick-keys-file'),
  pickOutputFile: (suggested) => ipcRenderer.invoke('pick-output-file', suggested),
  openPath: (target) => ipcRenderer.invoke('open-path', target),
  saveLog: (text) => ipcRenderer.invoke('save-log', text),
  runAttack: (opts) => ipcRenderer.invoke('run-attack', opts),
  stopAttack: () => ipcRenderer.invoke('stop-attack'),
  readTag: (opts) => ipcRenderer.invoke('read-tag', opts),
  readDumpFile: (file) => ipcRenderer.invoke('read-dump-file', file),
  onOutput: (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on('cli-output', h);
    return () => ipcRenderer.removeListener('cli-output', h);
  },
  onExit: (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on('cli-exit', h);
    return () => ipcRenderer.removeListener('cli-exit', h);
  },
});
