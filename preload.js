'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  info: () => ipcRenderer.invoke('app:info'),
  getConfig: () => ipcRenderer.invoke('config:get'),
  saveSettings: (patch) => ipcRenderer.invoke('settings:save', patch),
  finishOnboarding: (patch) => ipcRenderer.invoke('onboarding:finish', patch),
  chooseDir: () => ipcRenderer.invoke('dialog:chooseDir'),
  scan: (opts) => ipcRenderer.invoke('memory:scan', opts || {}),
  previewMemory: (opts) => ipcRenderer.invoke('memory:preview', opts || {}),
  commitMaster: (opts) => ipcRenderer.invoke('memory:commit', opts || {}),
  consolidate: (opts) => ipcRenderer.invoke('memory:consolidate', opts || {}),
  readMaster: () => ipcRenderer.invoke('memory:read'),
  readSource: (filePath) => ipcRenderer.invoke('source:read', filePath),
  openSource: (filePath) => ipcRenderer.invoke('source:open', filePath),
  openFile: () => ipcRenderer.invoke('memory:openFile'),
  openDir: () => ipcRenderer.invoke('memory:openDir'),
  changeDir: (dir) => ipcRenderer.invoke('memory:changeDir', dir),
  switchStatus: () => ipcRenderer.invoke('switch:status'),
  switchSet: (id, mode) => ipcRenderer.invoke('switch:set', { id, mode }),
  switchAll: (mode) => ipcRenderer.invoke('switch:all', { mode }),
  historyList: () => ipcRenderer.invoke('history:list'),
  historyRead: (id) => ipcRenderer.invoke('history:read', id),
  historyRollback: (id) => ipcRenderer.invoke('history:rollback', id),
  nativeRead: (id) => ipcRenderer.invoke('native:read', { id }),
  nativeSave: (id, content) => ipcRenderer.invoke('native:save', { id, content }),
  scheduleGet: () => ipcRenderer.invoke('schedule:get'),
  scheduleSave: (patch) => ipcRenderer.invoke('schedule:save', patch || {}),
  licenseActivate: (key) => ipcRenderer.invoke('license:activate', key),
  planGet: () => ipcRenderer.invoke('plan:get'),
  requestExit: () => ipcRenderer.invoke('app:requestExit'),
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', url)
});
