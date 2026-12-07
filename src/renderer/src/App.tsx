import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Sidebar, type PageId } from './components/Sidebar'
import {
  parseLayout,
  restorePane,
  type BrowserPage,
  type PaneId,
  type PaneLayout
} from './lib/layout'
import { OfficePage } from './pages/OfficePage'
import { CodePage } from './pages/CodePage'
import { CommandsPage } from './pages/CommandsPage'
import { SettingsPage } from './pages/SettingsPage'
import { WorkflowsPage } from './pages/WorkflowsPage'
import { RadialMenu } from './components/RadialMenu'
import { WindowControlsGuard } from './components/WindowControlsGuard'
import { ReviewHost } from './components/ReviewDialog'
import { applyColors, parseOverrides, type ColorOverrides } from './lib/colors'
import { ToastProvider, useToast } from './lib/toast'
import { ConfirmProvider } from './lib/confirm'
import { store } from './lib/store'
import { useBrowserState } from './lib/browserState'
import { ACTIONS, comboOf, type ActionId } from './lib/shortcuts'
import { useKeyMap } from './lib/keymap'

export type { BrowserState } from './lib/browserState'

type Theme = 'light' | 'dark'

/** 「rgb(1 2 3)」「#abc」などを #rrggbb に (タイトルバーの色用) */
function toHex(css: string): string {
  if (css.startsWith('#'))
    return css.length === 4 ? '#' + [...css.slice(1)].map((c) => c + c).join('') : css
  const m = css.match(/\d+(\.\d+)?/g)
  if (!m || m.length < 3) return '#000000'
  return (
    '#' +
    m
      .slice(0, 3)
      .map((n) => Math.round(Number(n)).toString(16).padStart(2, '0'))
      .join('')
  )
}
const PAGES: PageId[] = ['office', 'code', 'workflows', 'commands', 'settings']

function Shell(): React.JSX.Element {
  const toast = useToast()
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = store.get('theme')
    if (saved === 'light' || saved === 'dark') return saved
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  })
  const [page, setPage] = useState<PageId>(() => {
    const saved = store.get('page') as PageId | null
    return saved && PAGES.includes(saved) ? saved : 'office'
  })
  const [colors, setColors] = useState<ColorOverrides>(() => parseOverrides(store.get('colors')))
  const keys = useKeyMap()
  const shortcuts = keys.actions
  // コマンドをターミナルへ送るときは、最後に使っていた Office / Code 画面のターミナルを使う
  const [lastBrowser, setLastBrowser] = useState<'office' | 'code'>(() =>
    store.get('page') === 'code' ? 'code' : 'office'
  )
  const [inject, setInject] = useState<{
    page: 'office' | 'code'
    text: string
    nonce: number
  } | null>(null)

  // 丸ボタンの機能 (送り先の画面ごと)
  const [action, setAction] = useState<{
    id: ActionId
    nonce: number
    page: BrowserPage
  } | null>(null)
  const [radialOpen, setRadialOpen] = useState(false)

  // 3 つの欄の表示・幅 (Office / Code ごとに保存)
  const [layouts, setLayouts] = useState<Record<BrowserPage, PaneLayout>>(() => ({
    office: parseLayout(store.get('layout.office')),
    code: parseLayout(store.get('layout.code'))
  }))
  const setLayout = (page: BrowserPage, l: PaneLayout): void => {
    setLayouts((cur) => ({ ...cur, [page]: l }))
    store.set(`layout.${page}`, JSON.stringify(l))
  }
  const restore = (page: BrowserPage, pane: PaneId): void => {
    setLayout(page, restorePane(layouts[page], pane))
    setPage(page)
  }

  const office = useBrowserState('office')
  const code = useBrowserState('code')

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    store.set('theme', theme)
    window.api.setTheme(theme)
  }, [theme])

  useEffect(() => {
    applyColors(theme, colors)
    store.set('colors', JSON.stringify(colors))
    // ウィンドウのボタン (最小化・最大化・閉じる) の色を画面に合わせる
    const cs = getComputedStyle(document.documentElement)
    const bg = cs.getPropertyValue('--bg').trim()
    const fg = cs.getPropertyValue('--text').trim()
    if (bg && fg) window.api.setTitleBarColors(toHex(bg), toHex(fg))
    const v = (name: string): string => cs.getPropertyValue(name).trim()
    window.api.setNoticePalette({
      card: v('--card'),
      card2: v('--card-2'),
      text: v('--text'),
      text2: v('--text-2'),
      muted: v('--muted'),
      line: v('--line'),
      accent: v('--accent'),
      onAccent: v('--on-accent'),
      ok: v('--ok'),
      danger: v('--danger'),
      warn: v('--warn'),
      dark: theme === 'dark'
    })
  }, [theme, colors])

  // 承認待ちの通知をクリックしたら、ワークフロー画面へ
  useEffect(() => window.api.workflows.onOpen(() => setPage('workflows')), [])

  useEffect(() => {
    store.set('page', page)
    if (page === 'office' || page === 'code') setLastBrowser(page)
  }, [page])

  const sendToTerminal = (text: string): void => {
    if (!(lastBrowser === 'office' ? office : code).currentDir) {
      toast('error', '先に Office / Code 画面でフォルダを開いてください')
      return
    }
    setInject({ page: lastBrowser, text, nonce: Date.now() })
    setPage(lastBrowser)
  }

  /** 機能を開く (Office / Code 以外の画面にいるときは、最後に使った方へ移る) */
  const runAction = useCallback(
    (id: ActionId) => {
      const target: BrowserPage = page === 'office' || page === 'code' ? page : lastBrowser
      setPage(target)
      setAction({ id, nonce: Date.now(), page: target })
    },
    [page, lastBrowser]
  )

  // ショートカット: Ctrl+O で丸ボタンを開く・各機能のキー・開いている間は文字キーだけでも選べる
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {})
  useLayoutEffect(() => {
    keyRef.current = (e: KeyboardEvent): void => {
      const el = e.target as HTMLElement | null
      if (el?.closest?.('.xterm, .shortcut-input')) return
      if (radialOpen && e.key === 'Escape') {
        setRadialOpen(false)
        return
      }
      const combo = comboOf(e)
      if (!combo) return
      if (combo === keys.commands.menu) {
        e.preventDefault()
        setRadialOpen((o) => !o)
        return
      }
      const hit =
        ACTIONS.find((a) => shortcuts[a.id] === combo) ??
        (radialOpen && !e.ctrlKey && !e.metaKey && !e.altKey
          ? ACTIONS.find((a) => shortcuts[a.id].split('+').pop() === combo.split('+').pop())
          : undefined)
      if (hit) {
        e.preventDefault()
        e.stopPropagation()
        setRadialOpen(false)
        runAction(hit.id)
      }
    }
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => keyRef.current(e)
    // ファイル一覧のキー操作より先に受け取る
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  return (
    <div className={`app platform-${window.api.platform}`}>
      <WindowControlsGuard />
      <ReviewHost />
      <Sidebar
        page={page}
        onPage={setPage}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        docked={{ office: layouts.office.hidden, code: layouts.code.hidden }}
        onRestore={restore}
      />
      <main className="main">
        {/* 両ページとも常に表示しておき、切替は非表示にするだけ (ターミナルを止めないため) */}
        <div className={`page-slot ${page === 'office' ? '' : 'hidden'}`}>
          <OfficePage
            state={office}
            active={page === 'office'}
            action={action?.page === 'office' ? action : null}
            terminalInject={inject?.page === 'office' ? inject : null}
            layout={layouts.office}
            onLayout={(l) => setLayout('office', l)}
          />
        </div>
        <div className={`page-slot ${page === 'code' ? '' : 'hidden'}`}>
          <CodePage
            state={code}
            active={page === 'code'}
            action={action?.page === 'code' ? action : null}
            terminalInject={inject?.page === 'code' ? inject : null}
            layout={layouts.code}
            onLayout={(l) => setLayout('code', l)}
          />
        </div>
        <div className={`page-slot ${page === 'workflows' ? '' : 'hidden'}`}>
          <WorkflowsPage />
        </div>
        <div className={`page-slot ${page === 'commands' ? '' : 'hidden'}`}>
          <CommandsPage onSendToTerminal={sendToTerminal} />
        </div>
        <div className={`page-slot ${page === 'settings' ? '' : 'hidden'}`}>
          <SettingsPage theme={theme} onTheme={setTheme} colors={colors} onColors={setColors} />
        </div>
      </main>
      <RadialMenu
        open={radialOpen}
        onOpenChange={setRadialOpen}
        onAction={runAction}
        shortcuts={shortcuts}
      />
    </div>
  )
}

export default function App(): React.JSX.Element {
  return (
    <ToastProvider>
      <ConfirmProvider>
        <Shell />
      </ConfirmProvider>
    </ToastProvider>
  )
}
