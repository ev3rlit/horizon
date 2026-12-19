const { contextBridge, ipcRenderer } = require('electron')

// No renderer-chosen filesystem paths, generic channels, or Node APIs.
contextBridge.exposeInMainWorld('everlight', {
  platform: process.platform,
  versions: { electron: process.versions.electron, chrome: process.versions.chrome },
  startupWorld: () => ipcRenderer.invoke('world:startup'),
  openWorld: () => ipcRenderer.invoke('world:open'),
  saveWorld: (name, source) => ipcRenderer.invoke('world:save', name, source),
})
