'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  launchEdge: () => ipcRenderer.invoke('launch-edge'),
  saveAuth: () => ipcRenderer.invoke('save-auth'),
  restoreAuth: () => ipcRenderer.invoke('restore-auth'),
  status: () => ipcRenderer.invoke('status'),
  extract: (urls, waitMs, mode, opts) => ipcRenderer.invoke('extract', urls, waitMs, mode, opts),
  listPages: () => ipcRenderer.invoke('list-pages'),
  scanCatalog: () => ipcRenderer.invoke('scan-catalog'),
  scanKnowledge: () => ipcRenderer.invoke('scan-knowledge'),
  scanHomeworkExams: () => ipcRenderer.invoke('scan-homework-exams'),
  extractOpen: (pages, waitMs) => ipcRenderer.invoke('extract-open', pages, waitMs),
  saveFile: (name, content) => ipcRenderer.invoke('save-file', name, content),
  saveBatch: (files) => ipcRenderer.invoke('save-batch', files),
  saveToBin: (files) => ipcRenderer.invoke('save-to-bin', files),
  openBin: () => ipcRenderer.invoke('open-bin'),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  notify: (opts) => ipcRenderer.invoke('notify', opts),
  minimize: () => ipcRenderer.invoke('window-minimize'),
  maximize: () => ipcRenderer.invoke('window-maximize'),
  requestClose: () => ipcRenderer.invoke('window-request-close'),
  setTitleBarTheme: (theme) => ipcRenderer.invoke('set-titlebar-theme', theme),
  onProgress: (cb) => { ipcRenderer.removeAllListeners('progress'); ipcRenderer.on('progress', (e, payload) => cb(payload)); },
  onAskExit: (cb) => { ipcRenderer.on('ask-exit', () => cb()); },
  confirmQuit: () => { ipcRenderer.send('confirm-quit'); },
  // MD 阅读编辑器
  readMdFile: (p) => ipcRenderer.invoke('read-md-file', p),
  pickMdFile: () => ipcRenderer.invoke('pick-md-file'),
  writeMdFile: (p, content) => ipcRenderer.invoke('write-md-file', p, content),
  // 软件更新
  updateInfo: () => ipcRenderer.invoke('update-info'),
  pickUpdatePackage: () => ipcRenderer.invoke('pick-update-package'),
  applyUpdate: (p) => ipcRenderer.invoke('apply-update', p),
  restartApp: () => ipcRenderer.invoke('restart-app'),
  openUpdateDir: () => ipcRenderer.invoke('open-update-dir'),
});
