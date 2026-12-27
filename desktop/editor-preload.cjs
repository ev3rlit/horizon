const { contextBridge, ipcRenderer } = require('electron')

// A closed vocabulary, no renderer-selected channel or root. The Electron
// event and its sender never cross the isolated world boundary.
const allowed = new Set([
  'choose',
  'resume',
  'remember',
  'forget',
  'activate',
  'release',
  'list',
  'relink',
  'read',
  'write',
  'publish-library',
  'copy',
  'watch',
  'unwatch',
  'ready',
  'leave',
])
if (process.isMainFrame)
  contextBridge.exposeInMainWorld('everlightProject', {
    run(command) {
      if (!allowed.has(command?.kind)) throw new Error('지원하지 않는 프로젝트 작업입니다.')
      return ipcRenderer.invoke('editor:project', command)
    },
    subscribe(listener) {
      const receive = (_event, change) => listener(change)
      ipcRenderer.on('editor:change', receive)
      return () => ipcRenderer.removeListener('editor:change', receive)
    },
  })

if (process.isMainFrame)
  contextBridge.exposeInMainWorld('everlightRL', {
    run(command) {
      return ipcRenderer.invoke('editor:rl', command)
    },
    subscribe(listener) {
      const receive = (_event, data) => listener(data)
      ipcRenderer.on('editor:rl-summary', receive)
      return () => ipcRenderer.removeListener('editor:rl-summary', receive)
    },
  })
