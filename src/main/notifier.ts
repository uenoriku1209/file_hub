/**
 * File Hub の見た目に合わせた通知 (Windows 標準の通知の代わり)。
 * 画面の右下に小さなウィンドウを出し、重なるときは上へ積む。
 * 色はアプリの画面から受け取った値 (setPalette) を使う
 */
import { BrowserWindow, screen } from 'electron'

export type NoticeKind = 'info' | 'success' | 'error' | 'approve'

export interface Notice {
  title: string
  body?: string
  kind?: NoticeKind
  onClick?: () => void
}

export interface Palette {
  card: string
  card2: string
  text: string
  text2: string
  muted: string
  line: string
  accent: string
  onAccent: string
  ok: string
  danger: string
  warn: string
  dark: boolean
}

let palette: Palette = {
  card: '#fffdf9',
  card2: '#f6f2ea',
  text: '#1f1b16',
  text2: '#5a5249',
  muted: '#8f877c',
  line: '#ebe5da',
  accent: '#1f1b16',
  onAccent: '#ffffff',
  ok: '#1f9d63',
  danger: '#dc4b4b',
  warn: '#c98a12',
  dark: false
}

export function setPalette(p: Partial<Palette>): void {
  palette = { ...palette, ...p }
}

const WIDTH = 360
const HEIGHT = 104
const GAP = 10
const MARGIN = 14
const MAX = 4

interface Popup {
  win: BrowserWindow
  timer: NodeJS.Timeout | null
  ms: number
}
const popups: Popup[] = []
const popupIds = new Set<number>()

/** 通知のウィンドウか (メインのウィンドウを探すときに除く) */
export function isPopup(w: BrowserWindow): boolean {
  return popupIds.has(w.id)
}

/** メインのウィンドウ */
export function mainWindow(): BrowserWindow | undefined {
  return BrowserWindow.getAllWindows().find((w) => !popupIds.has(w.id) && !w.isDestroyed())
}

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

const ICONS: Record<NoticeKind, string> = {
  info: '<path d="M12 16v-4M12 8h.01"/><circle cx="12" cy="12" r="9"/>',
  success: '<path d="m8.5 12.5 2.5 2.5 5-5.5"/><circle cx="12" cy="12" r="9"/>',
  error: '<path d="M12 8v5M12 16h.01"/><circle cx="12" cy="12" r="9"/>',
  approve:
    '<path d="M12 3 4.5 6v5.5c0 4.5 3.2 8 7.5 9.5 4.3-1.5 7.5-5 7.5-9.5V6z"/><path d="m9 12 2 2 4-4"/>'
}

function html(n: Notice): string {
  const p = palette
  const kind = n.kind ?? 'info'
  const tone =
    kind === 'error' ? p.danger : kind === 'success' ? p.ok : kind === 'approve' ? p.warn : p.accent
  const shadow = p.dark ? 'rgba(0,0,0,.45)' : 'rgba(40,28,10,.16)'
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>
*{box-sizing:border-box;margin:0}
html,body{height:100%;background:transparent;overflow:hidden;user-select:none}
body{padding:8px;font:13px/1.45 'Segoe UI','Yu Gothic UI','Meiryo UI','Hiragino Sans',system-ui,sans-serif;color:${p.text}}
.n{position:relative;height:100%;display:flex;gap:12px;align-items:center;padding:12px 34px 12px 14px;
  border-radius:18px;background:${p.card};box-shadow:0 10px 28px ${shadow},0 0 0 1px ${p.line};cursor:pointer;
  animation:pop .32s cubic-bezier(.2,1.4,.4,1)}
.n:hover{box-shadow:0 12px 32px ${shadow},0 0 0 1.5px ${tone}}
.i{flex:none;width:40px;height:40px;border-radius:14px;display:grid;place-items:center;color:${tone};
  background:color-mix(in srgb,${tone} 14%,${p.card});transform:rotate(-6deg);animation:wig .55s .15s ease-out}
.t{min-width:0;flex:1}
.h{display:flex;align-items:center;gap:6px;font-size:10.5px;color:${p.muted};margin-bottom:1px}
.h b{display:inline-grid;place-items:center;width:15px;height:15px;border-radius:5px;background:${p.accent};color:${p.onAccent};font-size:9px}
.ti{font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bo{color:${p.text2};font-size:12px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.x{position:absolute;top:8px;right:8px;width:22px;height:22px;border:0;border-radius:8px;background:transparent;
  color:${p.muted};font-size:15px;line-height:1;cursor:pointer}
.x:hover{background:${p.card2};color:${p.text}}
.bar{position:absolute;left:18px;right:18px;bottom:6px;height:3px;border-radius:2px;background:${p.card2};overflow:hidden}
.bar i{display:block;height:100%;background:${tone};opacity:.55;transform-origin:left;animation:bar var(--ms) linear forwards}
.n:hover .bar i{animation-play-state:paused}
.out{animation:out .2s ease-in forwards}
@keyframes pop{from{opacity:0;transform:translateX(30px) scale(.92)}}
@keyframes wig{30%{transform:rotate(8deg) scale(1.1)}60%{transform:rotate(-10deg)}}
@keyframes bar{to{transform:scaleX(0)}}
@keyframes out{to{opacity:0;transform:translateX(30px) scale(.95)}}
</style></head><body>
<div class="n" id="n" title="クリックで File Hub を開く">
<div class="i"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[kind]}</svg></div>
<div class="t"><div class="h"><b>F</b>File Hub</div><div class="ti">${esc(n.title)}</div>${n.body ? `<div class="bo">${esc(n.body)}</div>` : ''}</div>
<button class="x" id="x" title="閉じる">×</button>
${n.kind === 'approve' ? '' : '<div class="bar"><i></i></div>'}
</div>
<script>
const n=document.getElementById('n');let gone=false
const say=(m)=>{document.title=m+':'+Date.now()}
n.addEventListener('click',()=>say('click'))
document.getElementById('x').addEventListener('click',(e)=>{e.stopPropagation();say('close')})
n.addEventListener('mouseenter',()=>say('hover'))
n.addEventListener('mouseleave',()=>say('leave'))
window.bye=()=>{if(gone)return;gone=true;n.classList.add('out')}
</script></body></html>`
}

function layout(): void {
  const area = screen.getPrimaryDisplay().workArea
  let y = area.y + area.height - MARGIN
  for (const p of popups) {
    if (p.win.isDestroyed()) continue
    y -= HEIGHT
    p.win.setBounds({ x: area.x + area.width - WIDTH - MARGIN, y, width: WIDTH, height: HEIGHT })
    y -= GAP
  }
}

function dismiss(p: Popup, animate = true): void {
  if (p.timer) clearTimeout(p.timer)
  p.timer = null
  const i = popups.indexOf(p)
  if (i < 0) return
  popups.splice(i, 1)
  const finish = (): void => {
    if (!p.win.isDestroyed()) p.win.destroy()
    layout()
  }
  if (animate && !p.win.isDestroyed()) {
    p.win.webContents.executeJavaScript('window.bye && window.bye()').catch(() => {})
    setTimeout(finish, 200)
  } else finish()
}

function arm(p: Popup): void {
  if (p.timer) clearTimeout(p.timer)
  p.timer = null
  if (p.ms <= 0) return
  p.timer = setTimeout(() => dismiss(p), p.ms)
}

/** 通知を出す */
export function notify(n: Notice): () => void {
  // 古いものから消す
  while (popups.length >= MAX) dismiss(popups[popups.length - 1], false)
  // 承認待ちは、決めるまで (アプリで決めると自動で消える) 出しておく
  const ms = n.kind === 'approve' ? 0 : n.kind === 'error' ? 12000 : 7000
  const win = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: false,
    hasShadow: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  popupIds.add(win.id)
  win.setAlwaysOnTop(true, 'screen-saver')
  const p: Popup = { win, timer: null, ms }
  popups.unshift(p)
  layout()
  win.on('closed', () => popupIds.delete(win.id))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.on('page-title-updated', (e, title) => {
    e.preventDefault()
    const m = title.split(':')[0]
    if (m === 'click') {
      dismiss(p)
      n.onClick?.()
    } else if (m === 'close') dismiss(p)
    else if (m === 'hover' && p.timer) {
      clearTimeout(p.timer)
      p.timer = null
    } else if (m === 'leave') arm(p)
  })
  win.webContents.once('did-finish-load', () => {
    if (win.isDestroyed()) return
    win.webContents
      .executeJavaScript(`document.documentElement.style.setProperty('--ms','${ms}ms')`)
      .catch(() => {})
    win.showInactive()
    arm(p)
  })
  win
    .loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html(n)))
    .catch(() => dismiss(p, false))
  return () => dismiss(p)
}

/** すべて閉じる (終了するとき) */
export function closeAllNotices(): void {
  for (const p of [...popups]) dismiss(p, false)
}
