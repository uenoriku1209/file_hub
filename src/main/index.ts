import { app, shell, BrowserWindow, nativeTheme, ipcMain, protocol, net, Menu } from 'electron'
import { pathToFileURL } from 'url'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { registerIpc } from './ipc'
import { killAll } from './terminal'
import { shutdownPdfWorkers } from './pdfConvert'
import { fixPath } from './shellEnv'

// 音声・動画を途中から再生できるよう、ファイルを読む専用の URL (filehub-media://local/<パス>)
protocol.registerSchemesAsPrivileged([
  { scheme: 'filehub-media', privileges: { secure: true, stream: true, supportFetchAPI: true } }
])

function createWindow(): void {
  const mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 980,
    minHeight: 620,
    show: false,
    autoHideMenuBar: true,
    title: 'File Hub',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#14181d' : '#eef1f5',
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  mainWindow.on('closed', () => killAll())

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(async () => {
  electronApp.setAppUserModelId('com.filehub.app')

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  // テーマに合わせてネイティブのダイアログ等の色を切り替える
  ipcMain.on('theme:set', (_e, mode: 'light' | 'dark') => {
    nativeTheme.themeSource = mode
  })

  protocol.handle('filehub-media', (req) => {
    const p = decodeURIComponent(new URL(req.url).pathname.replace(/^\//, ''))
    return net.fetch(pathToFileURL(p).href, { headers: req.headers })
  })

  // 既定のメニューの Ctrl+W (ウィンドウを閉じる) などがアプリのショートカットとぶつかるため、
  // macOS では編集メニューだけ、ほかの OS ではメニューなしにする
  Menu.setApplicationMenu(
    process.platform === 'darwin'
      ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }])
      : null
  )

  // macOS で Finder から起動しても git / uv / node などが見つかるよう PATH を整える
  await fixPath().catch(() => {})
  registerIpc()
  createWindow()

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// 変換のために起動した Office を閉じてから終了する
let shuttingDown = false
app.on('before-quit', (e) => {
  if (shuttingDown) return
  shuttingDown = true
  e.preventDefault()
  shutdownPdfWorkers()
    .catch(() => {})
    .finally(() => app.quit())
})

app.on('window-all-closed', () => {
  killAll()
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
