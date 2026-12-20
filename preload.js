const { contextBridge, ipcRenderer } = require('electron');
const { injectBrowserAction } = require('electron-chrome-extensions/browser-action');

injectBrowserAction(); // 툴바의 <browser-action-list>

contextBridge.exposeInMainWorld('browserAPI', {
  minimizeWindow: () => ipcRenderer.invoke('window:minimize'),
  maximizeWindow: () => ipcRenderer.invoke('window:maximize'),
  closeWindow: () => ipcRenderer.invoke('window:close'),
  onWindowMaximized: (callback) => {
    ipcRenderer.on('window-maximized', (_, isMaximized) => callback(isMaximized));
  },
  tabActivated: (id) => ipcRenderer.send('tab:activated', id),
  onSelectTab: (callback) => ipcRenderer.on('select-tab', (_, id) => callback(id)),
  onCloseTab: (callback) => ipcRenderer.on('close-tab', (_, id) => callback(id)),
  detachTab: (url, partition) => ipcRenderer.invoke('tab:detach', url, partition),
  startTabDrag: (opts) => ipcRenderer.invoke('tab:drag-start', opts),
  moveTabDrag: (dragId) => ipcRenderer.send('tab:drag-move', dragId),
  endTabDrag: (dragId) => ipcRenderer.invoke('tab:drag-end', dragId),
  onAttachTab: (callback) => ipcRenderer.on('attach-tab', (_, data) => callback(data)),
  onDropTarget: (callback) => ipcRenderer.on('tab-drop-target', (_, active) => callback(active)),
  getAdblockAllowlist: () => ipcRenderer.invoke('adblock:get-allowlist'),
  toggleAdblockHost: (host) => ipcRenderer.invoke('adblock:toggle-host', host),
  onAdblockAllowlistUpdated: (callback) => ipcRenderer.on('adblock-allowlist-updated', (_, list) => callback(list)),
  exportDataFile: (opts) => ipcRenderer.invoke('data:export', opts),
  importDataFile: () => ipcRenderer.invoke('data:import'),
  disposePrivate: (partition) => ipcRenderer.invoke('private:dispose', partition),
  onShortcut: (callback) => ipcRenderer.on('shortcut', (_, key) => callback(key)),
  onOpenUrlInNewTab: (callback) => {
    ipcRenderer.on('open-url-in-new-tab', (_, url, partition) => callback(url, partition));
  }
});

