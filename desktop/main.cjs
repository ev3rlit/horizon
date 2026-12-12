const { app, BrowserWindow, session } = require('electron')
const path = require('node:path')

const dev = !app.isPackaged && process.argv.includes('--astra-dev')
const devUrl = 'http://127.0.0.1:5173'
function openStudio() {
  const win = new BrowserWindow({
    title: 'Astra Engine',
    width: 1512,
    height: 940,
    minWidth: 900,
    minHeight: 590,
    backgroundColor: '#101214',
    autoHideMenuBar: true,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  if (dev) win.loadURL(devUrl)
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))
}
app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_web, _perm, callback) => callback(false))
  openStudio()
  app.on('activate', () => {
    if (!BrowserWindow.getAllWindows().length) openStudio()
  })
})
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
