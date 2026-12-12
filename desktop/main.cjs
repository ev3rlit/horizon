const { app, BrowserWindow, dialog, ipcMain, session } = require('electron')
const path = require('node:path')
const fs = require('node:fs/promises')
const { pathToFileURL } = require('node:url')

const args = process.argv.slice(1)
const flag = (name) => args.find((a) => a.startsWith('--' + name + '='))?.slice(name.length + 3)
app.enableSandbox()
if (args.includes('--software')) app.commandLine.appendSwitch('use-angle', 'swiftshader')
const dev = !app.isPackaged && args.includes('--astra-dev')
const player = args.includes('--player')
const page = player ? 'player.html' : 'index.html'
const location = dev
  ? new URL('http://127.0.0.1:5173/' + page)
  : pathToFileURL(path.join(__dirname, '..', 'dist', page))
for (const name of ['world', 'frame', 'bookmark'])
  if (flag(name)) location.searchParams.set(name, flag(name))
if (args.includes('--gate')) location.searchParams.set('gate', '1')
if (args.includes('--paused')) location.searchParams.set('paused', '1')
if (args.includes('--webgl')) location.searchParams.set('gl', '1')
if (args.includes('--standard-depth')) location.searchParams.set('standardDepth', '1')
const filters = [{ name: 'Astra 월드', extensions: ['json'] }]
const limit = 1024 * 1024
async function readWorld(file) {
  if (!file || path.extname(file).toLowerCase() !== '.json') throw new Error('JSON 파일을 선택하세요.')
  const stat = await fs.stat(file)
  if (!stat.isFile() || stat.size > limit) throw new Error('1 MiB 이하의 일반 JSON 파일이 필요합니다.')
  const handle = await fs.open(file, 'r')
  try {
    const buffer = Buffer.alloc(limit + 1)
    let bytesRead = 0
    while (bytesRead <= limit) {
      const part = await handle.read(buffer, bytesRead, buffer.length - bytesRead)
      if (!part.bytesRead) break
      bytesRead += part.bytesRead
    }
    if (bytesRead > limit) throw new Error('월드 문서는 1 MiB 이하여야 합니다.')
    return { name: path.basename(file), text: buffer.toString('utf8', 0, bytesRead) }
  } finally {
    await handle.close()
  }
}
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
    if (typeof name !== 'string' || typeof source !== 'string' || Buffer.byteLength(source) > limit)
      throw new Error('월드 문서를 저장할 수 없습니다.')
    const data = JSON.parse(source)
    if (!data || data.version !== 1 || typeof data.name !== 'string') throw new Error('월드 형식 오류')
    const clean =
      name
        .replace(/[^\p{L}\p{N}_ -]/gu, '-')
        .slice(0, 60)
        .trim() || 'world'
    const result = await dialog.showSaveDialog(win, { filters, defaultPath: clean + '.json' })
    if (result.canceled || !result.filePath) return false
    if (path.extname(result.filePath).toLowerCase() !== '.json')
      throw new Error('확장자는 .json이어야 합니다.')
    await fs.writeFile(result.filePath, source, 'utf8')
    return true
  })
}
function openWindow() {
  const win = new BrowserWindow({
    title: player ? 'Astra Player' : 'Astra Engine',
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
