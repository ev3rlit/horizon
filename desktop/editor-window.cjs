const { createProjectHost } = require('./project.cjs')
const { createProfile } = require('./project-profile.cjs')
const { randomUUID } = require('node:crypto')
const { app } = require('electron')

function editorWindows({ ipcMain, dialog, trusted, startup }) {
  const windows = new WeakMap()
  ipcMain.handle('editor:rl', async (event, cmd) => {
    const host = windows.get(trusted(event))
    if (!host) throw new Error('승인되지 않은 에디터 창입니다.')
    try {
      return await host.rl.run(cmd)
    } catch {
      throw new Error('강화학습 기록 또는 연결을 확인하세요.')
    }
  })
  ipcMain.handle('editor:project', (event, command) => {
    const win = trusted(event)
    const host = windows.get(win)
    if (!host) throw new Error('승인되지 않은 에디터 창입니다.')
    return host.run(command)
  })
  return (win) => {
    const web = win.webContents
    let ready = false,
      permitted = false,
      pending
    function guard(event, reason) {
      if (permitted || !ready || web.isDestroyed() || web.isCrashed()) return
      event.preventDefault()
      if (pending) return
      pending = { id: randomUUID(), reason }
      web.send('editor:change', { kind: 'close', ...pending })
    }
    const quit = (event) => guard(event, 'quit')
    app.on('before-quit', quit)
    win.on('close', (event) => guard(event, 'window'))
    web.on('will-prevent-unload', (event) => {
      if (permitted) event.preventDefault()
    })
    function reset() {
      ready = false
      permitted = false
      pending = undefined
      windows.get(win)?.dispose()
      windows.delete(win)
    }
    web.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) reset()
    })
    web.on('render-process-gone', reset)
    win.once('closed', () => {
      app.off('before-quit', quit)
      reset()
    })
    web.on('did-navigate', () => {
      reset()
      const project = createProjectHost({
        startup,
        profile: createProfile(app.getPath('userData')),
        copy: async (name, ext) => {
          const result = await dialog.showSaveDialog(win, {
            title: '월드 사본 저장',
            defaultPath: name,
            filters: [{ name: '월드 사본', extensions: [ext] }],
          })
          return result.canceled ? undefined : result.filePath
        },
        select: async (sample) => {
          // Resolve only bundled examples by name, never a path from the renderer.
          if (sample === 'motion-deformation' && !app.isPackaged)
            return require('node:path').resolve(__dirname, '..', 'examples', 'motion-deformation')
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
      const rl = require('./rl-bridge.cjs').bridge(
        async () => {
          const result = await dialog.showOpenDialog(win, {
            title: '강화학습 기록 열기',
            properties: ['openDirectory'],
          })
          return result.canceled ? undefined : result.filePaths[0]
        },
        (data) => {
          if (windows.get(win) === host && !web.isDestroyed()) web.send('editor:rl-summary', data)
        },
      )
      const host = {
        rl,
        dispose() {
          rl.dispose()
          project.dispose()
        },
        run(command) {
          if (command?.kind === 'ready') {
            ready = true
            return { ok: true }
          }
          if (command?.kind === 'leave') {
            if (!pending || pending.id !== command.id) throw new Error('만료된 종료 요청입니다.')
            const { reason } = pending
            pending = undefined
            if (command.allow === true) {
              permitted = true
              setImmediate(() => {
                if (windows.get(win) !== host) return
                if (reason === 'quit') app.quit()
                else win.close()
              })
            }
            return { ok: true }
          }
          return project.run(command)
        },
      }
      windows.set(win, host)
    })
  }
}
module.exports = { editorWindows }
