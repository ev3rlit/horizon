const { createProjectHost } = require('./project.cjs')

function editorWindows({ ipcMain, dialog, trusted }) {
  const windows = new WeakMap()
  ipcMain.handle('editor:project', (event, command) => {
    const win = trusted(event)
    const host = windows.get(win)
    if (!host) throw new Error('승인되지 않은 에디터 창입니다.')
    return host.run(command)
  })
  return (win) => {
    const web = win.webContents
    function reset() {
      windows.get(win)?.dispose()
      windows.delete(win)
    }
    web.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) reset()
    })
    web.on('render-process-gone', reset)
    win.once('closed', reset)
    web.on('did-navigate', () => {
      reset()
      const host = createProjectHost({
        select: async () => {
          const result = await dialog.showOpenDialog(win, {
            title: 'Everlight 프로젝트 폴더 열기',
            properties: ['openDirectory'],
          })
          return result.canceled ? undefined : result.filePaths[0]
        },
        notify: (change) => {
          if (windows.get(win) === host && !web.isDestroyed()) web.send('editor:change', change)
        },
      })
      windows.set(win, host)
    })
  }
}
module.exports = { editorWindows }
