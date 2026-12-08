import { app, shell, BrowserWindow, nativeTheme, ipcMain, protocol, net, Menu } from 'electron'
import { pathToFileURL } from 'url'
import { join } from 'path'
import { readFileSync, writeFileSync } from 'fs'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { registerIpc } from './ipc'
import { killAll } from './terminal'
import { shutdownPdfWorkers } from './pdfConvert'
import { fixPath } from './shellEnv'
import { startWorkflows, stopWorkflows } from './workflows'
import { closeAllNotices, mainWindow as findMainWindow, setPalette, type Palette } from './notifier'

// 音声・動画を途中から再生できるよう、ファイルを読む専用の URL (filehub-media://local/<パス>)
protocol.registerSchemesAsPrivileged([
  { scheme: 'filehub-media', privileges: { secure: true, stream: true, supportFetchAPI: true } }
])

/** ウィンドウの大きさ・最大化を覚えておく (初めては最大化して開く) */
interface WinState {
  x?: number
  y?: number
  width: number
  height: number
  maximized: boolean
}
const statePath = (): string => join(app.getPath('userData'), 'window-state.json')
function loadWinState(): WinState {
  try {
    const v = JSON.parse(readFileSync(statePath(), 'utf8')) as WinState
    if (v.width > 400 && v.height > 300) return v
  } catch {
    /* 初回 */
  }
  return { width: 1360, height: 860, maximized: true }
}

const isMac = process.platform === 'darwin'
/** タイトルバーの高さ (アプリ上部のタブの列と同じ) */
const BAR_HEIGHT = 44

function createWindow(): void {
  const st = loadWinState()
  const dark = nativeTheme.shouldUseDarkColors
  const mainWindow = new BrowserWindow({
    x: st.x,
    y: st.y,
    width: st.width,
    height: st.height,
    minWidth: 980,
    minHeight: 620,
    show: false,
    autoHideMenuBar: true,
    title: 'File Hub',
    backgroundColor: dark ? '#0e0e10' : '#f4f4f5',
    // 枠のタイトルバーをなくし、アプリの画面を上端まで使う
    titleBarStyle: 'hidden',
    ...(isMac
      ? { trafficLightPosition: { x: 16, y: 15 } }
      : {
          titleBarOverlay: {
            color: dark ? '#0e0e10' : '#f4f4f5',
            symbolColor: dark ? '#f4f4f5' : '#18181b',
            height: BAR_HEIGHT
          }
        }),
    ...(process.platform !== 'darwin' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true
    }
  })

  mainWindow.on('ready-to-show', () => {
    if (st.maximized) mainWindow.maximize()
    mainWindow.show()
  })

  const saveState = (): void => {
    try {
      const b = mainWindow.getNormalBounds()
      const v: WinState = { ...b, maximized: mainWindow.isMaximized() }
      writeFileSync(statePath(), JSON.stringify(v))
    } catch {
      /* noop */
    }
  }
  mainWindow.on('close', saveState)

  ipcMain.removeAllListeners('window:titleBar')
  ipcMain.on('window:titleBar', (_e, bg: string, fg: string) => {
    if (isMac || mainWindow.isDestroyed()) return
    try {
      mainWindow.setTitleBarOverlay({ color: bg, symbolColor: fg, height: BAR_HEIGHT })
    } catch {
      /* 対応していない環境 */
    }
  })

  mainWindow.on('closed', () => {
    killAll()
    closeAllNotices()
  })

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
  // 通知の色をアプリの画面に合わせる
  ipcMain.on('notice:palette', (_e, p: Partial<Palette>) => setPalette(p))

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
  // ワークフローはアプリを開いている間だけ動く
  startWorkflows().catch((e) => console.error('workflows', e))

  app.on('activate', function () {
    if (!findMainWindow()) createWindow()
  })
})

// 変換のために起動した Office を閉じてから終了する
let shuttingDown = false
app.on('before-quit', (e) => {
  if (shuttingDown) return
  shuttingDown = true
  e.preventDefault()
  Promise.all([stopWorkflows(), shutdownPdfWorkers()])
    .catch(() => {})
    .finally(() => app.quit())
})

app.on('window-all-closed', () => {
  killAll()
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
