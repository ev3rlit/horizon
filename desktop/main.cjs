const { app, BrowserWindow, dialog, ipcMain, session } = require('electron')
const path = require('node:path')
const { readWorld, checkExport, saveWorld } = require('./files.cjs')
const { pathToFileURL } = require('node:url')

const args = process.argv.slice(1)
const flag = (name) => args.find((a) => a.startsWith('--' + name + '='))?.slice(name.length + 3)
app.enableSandbox()
if (args.includes('--software')) app.commandLine.appendSwitch('use-angle', 'swiftshader')
const dev = !app.isPackaged && args.includes('--everlight-dev')
const player = args.includes('--player')
const page = player ? 'player.html' : 'index.html'
const location = dev
  ? new URL('http://127.0.0.1:5173/' + page)
  : pathToFileURL(path.join(__dirname, '..', 'dist', page))
for (const name of ['world', 'frame', 'bookmark', 'virtual'])
  if (flag(name)) location.searchParams.set(name, flag(name))
if (args.includes('--clusters')) location.searchParams.set('clusters', '1')
if (args.includes('--geology')) location.searchParams.set('geology', '1')
if (args.includes('--terrain-pages')) location.searchParams.set('terrain-pages', '1')
if (args.includes('--micro')) location.searchParams.set('micro', '1')
if (args.includes('--river-flow')) location.searchParams.set('river-flow', '1')
if (args.includes('--gate')) location.searchParams.set('gate', '1')
if (args.includes('--paused')) location.searchParams.set('paused', '1')
if (player) for (const key of ['ui', 'replay']) {
  const value = flag(key)
  if (value) location.searchParams.set(key, value)
}
if (args.includes('--webgl')) location.searchParams.set('gl', '1')
if (args.includes('--standard-depth')) location.searchParams.set('standardDepth', '1')
const filters = [{ name: 'Everlight 월드', extensions: ['json'] }]
function trusted(event) {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (!win || event.senderFrame !== win.webContents.mainFrame || event.senderFrame.url !== location.href)
    throw new Error('승인되지 않은 창입니다.')
  return win
}
function registerFiles() {
  ipcMain.handle('world:startup', async (event) => {
    trusted(event)
    const file = flag('open')
    return file ? readWorld(path.resolve(file)) : null
  })
  ipcMain.handle('world:open', async (event) => {
    const result = await dialog.showOpenDialog(trusted(event), { filters, properties: ['openFile'] })
    return result.canceled ? null : readWorld(result.filePaths[0])
  })
  ipcMain.handle('world:save', async (event, name, source) => {
    const win = trusted(event)
    if (typeof name !== 'string') throw new Error('파일 이름이 필요합니다.')
    checkExport(source)
    const clean =
      name
        .replace(/[^\p{L}\p{N}_ -]/gu, '-')
        .slice(0, 60)
        .trim() || 'world'
    const result = await dialog.showSaveDialog(win, { filters, defaultPath: clean + '.json' })
    if (result.canceled || !result.filePath) return false
    await saveWorld(result.filePath, source)
    return true
  })
}
function openWindow() {
  const win = new BrowserWindow({
    title: player ? 'Everlight Player' : 'Everlight Engine',
    width: 1512,
    height: player ? 700 : 940,
    minWidth: 900,
    minHeight: 590,
    backgroundColor: '#101214',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  win.loadURL(location.href)
}
app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_web, _perm, callback) => callback(false))
  session.defaultSession.setPermissionCheckHandler(() => false)
  registerFiles()
  openWindow()
  app.on('activate', () => {
    if (!BrowserWindow.getAllWindows().length) openWindow()
  })
})
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
