import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Search,
  FolderOpen,
  RefreshCw,
  ChevronRight,
  ChevronLeft,
  ArrowUp,
  Folder,
  File,
  FileText,
  FileSpreadsheet,
  Presentation,
  FileImage,
  FileCode2,
  FileType2,
  FileKey2,
  FileAudio,
  FileVideo,
  Layers,
  Eye,
  SquareTerminal,
  X,
  Plus,
  PanelLeftClose,
  FolderPlus,
  FileArchive,
  MoreHorizontal,
  Pencil,
  Trash2,
  FolderInput,
  FolderOutput,
  ExternalLink,
  FolderSearch,
  Copy,
  Scissors,
  ClipboardPaste,
  CopyPlus,
  Undo2,
  Package,
  Link2,
  Star,
  Home as HomeIcon
} from 'lucide-react'
import type { FsEntry } from '../../../shared/types'
import { type Category, ARCHIVE_EXTS, categoryOf } from '../lib/fileTypes'
import { formatDate, formatSize, basename, parentDir, sepOf, errorMessage } from '../lib/format'
import { FolderTree } from './FolderTree'
import { TerminalPanel, type TerminalHandle, type TermMode } from './TerminalPanel'
import { TermDock } from './TermDock'
import { hidePane, restorePane, visiblePanes, type PaneId, type PaneLayout } from '../lib/layout'
import { GitPanel } from './GitPanel'
import { ContextMenu, type MenuEntry } from './ContextMenu'
import { MoveDialog } from './MoveDialog'
import { OrganizeModal } from './OrganizeModal'
import { useToast } from '../lib/toast'
import { useConfirm } from '../lib/confirm'
import { REVEAL_LABEL, TRASH_NAME, isMac } from '../lib/platform'
import type { BrowserState } from '../lib/browserState'
import { readPasteSource, setFileClip, useCutPaths } from '../lib/fileClipboard'
import { popUndo, pushUndo } from '../lib/undo'
import { comboOf, showCombo, type ActionId } from '../lib/shortcuts'
import { useKeyMap, type CommandId } from '../lib/keymap'
import { isFavorite, toggleFavorite, usePlaces } from '../lib/places'
import { Home } from './Home'
import { useFolderPeek } from './FolderPeek'

type SortKey = 'name' | 'mtime' | 'size'

interface Props {
  title: string
  page: 'office' | 'code'
  /** 左のフォルダ一覧の起点 (ホームのときは null) */
  rootDir: string | null
  categories: Category[]
  state: BrowserState
  /** この画面が表示中か (キー操作を受け付ける) */
  active: boolean
  renderPreview: (e: FsEntry) => ReactNode
  emptyIcon: ReactNode
  /** 絞り込み後に表示されているファイル一覧を親に通知 (一括処理用) */
  onVisibleFilesChange?: (files: FsEntry[]) => void
  /** 選択中のファイル・フォルダを親に通知 */
  onSelectionChange?: (entries: FsEntry[]) => void
  /** コマンド画面から送られた、ターミナルに入力する文字列 */
  terminalInject?: { text: string; nonce: number } | null
  /** 丸ボタン・ショートカットから送られた機能 (git / organize はここで開く) */
  action?: { id: ActionId; nonce: number } | null
  /** 3 つの欄の表示・幅 */
  layout: PaneLayout
  onLayout: (l: PaneLayout) => void
  /** プレビュー・ターミナルの横に足すタブ (例: プロジェクトのパッケージ管理)。
   *  key が変わって新しく現れたときは、そのタブに自動で切り替える */
  extraPanel?: { key: string; label: string; icon: ReactNode; node: ReactNode } | null
}

type Panel = 'preview' | 'terminal' | 'git' | 'extra'
/** 欄どうしの間の「つまみ」の幅 (px) */
const SPLIT = 12
/** これより細くすると、離したときに欄をしまう (px) */
const CLOSE_AT = 120
/** ドラッグ中の最小幅 (px) */
const FLOOR = 44

/** File Hub からドラッグを始めたファイル (アプリ内に落としたら移動として扱う) */
let draggingOut: string[] | null = null

/** 欄をしまうボタン */
function CollapseButton({
  disabled,
  onClick
}: {
  disabled: boolean
  onClick: () => void
}): React.JSX.Element {
  return (
    <button
      className="btn-icon small ghost max-btn"
      onClick={onClick}
      disabled={disabled}
      title={
        disabled
          ? '最後の欄はしまえません'
          : 'この欄をしまう（左の Office / Code タブの下から戻せます）'
      }
    >
      <PanelLeftClose size={14} />
    </button>
  )
}

export function fileIcon(cat?: Category, size = 16): ReactNode {
  switch (cat?.id) {
    case 'pdf':
      return <FileType2 size={size} />
    case 'word':
    case 'text':
      return <FileText size={size} />
    case 'excel':
      return <FileSpreadsheet size={size} />
    case 'ppt':
      return <Presentation size={size} />
    case 'image':
      return <FileImage size={size} />
    case 'archive':
      return <FileArchive size={size} />
    case 'keys':
      return <FileKey2 size={size} />
    case 'audio':
      return <FileAudio size={size} />
    case 'video':
      return <FileVideo size={size} />
    case 'other':
    case undefined:
      return <File size={size} />
    default:
      return <FileCode2 size={size} />
  }
}

const isEditable = (t: EventTarget | null): boolean => {
  const el = t as HTMLElement | null
  if (!el) return false
  return (
    el.tagName === 'INPUT' ||
    el.tagName === 'TEXTAREA' ||
    el.tagName === 'SELECT' ||
    el.isContentEditable ||
    !!el.closest('.xterm, .modal, .context-menu, .radial')
  )
}

const samePath = (a: string, b: string): boolean =>
  a.replace(/[\\/]+$/, '').toLowerCase() === b.replace(/[\\/]+$/, '').toLowerCase()

export function FileBrowser(p: Props): React.JSX.Element {
  const toast = useToast()
  const ask = useConfirm()
  const st = p.state
  const peek = useFolderPeek((path) => st.setCurrentDir(path))
  const keys = useKeyMap().commands
  /** メニューなどに出すキーの表記 */
  const kh = (id: CommandId): string => showCombo(keys[id])
  const places = usePlaces()
  const watchId = useId()
  const [entries, setEntries] = useState<FsEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [truncated, setTruncated] = useState(false)
  const [recursive, setRecursive] = useState(false)
  const [query, setQuery] = useState('')
  const [tags, setTags] = useState<Set<string>>(new Set())
  const [sort, setSort] = useState<SortKey>('name')
  const [panel, setPanel] = useState<Panel>('preview')
  // Git 画面の「戻る」で戻る先 (プレビュー or ターミナル)
  const [backPanel, setBackPanel] = useState<'preview' | 'terminal' | 'extra'>('preview')
  const [termMounted, setTermMounted] = useState(false)
  /** ターミナルの出し方 (タブ / プレビューの下 / 小窓) */
  const [termMode, setTermModeRaw] = useState<TermMode>(() => {
    try {
      const v = localStorage.getItem('term.mode')
      return v === 'split' || v === 'pip' ? v : 'tab'
    } catch {
      return 'tab'
    }
  })
  /** 下・小窓のターミナルを出しているか (しまってもシェルは動き続ける) */
  const [termDocked, setTermDocked] = useState(false)
  const setTermMode = (m: TermMode): void => {
    setTermModeRaw(m)
    try {
      localStorage.setItem('term.mode', m)
    } catch {
      /* 保存できなくても動く */
    }
    setTermMounted(true)
    if (m === 'tab') {
      setTermDocked(false)
      setPanel('terminal')
    } else {
      setTermDocked(true)
      setPanel((cur) => (cur === 'terminal' ? 'preview' : cur))
    }
  }
  /** 今のターミナルの見え方 (ターミナルのタブを開いているときはタブ表示) */
  const termView: TermMode = panel === 'terminal' ? 'tab' : termMode
  const termShown = panel === 'terminal' || (termMode !== 'tab' && termDocked && panel !== 'git')
  /** ターミナルを開く (今の出し方で) */
  const openTerminal = (): void => {
    setTermMounted(true)
    if (termMode === 'tab') setPanel('terminal')
    else setTermDocked(true)
  }
  const [gitMounted, setGitMounted] = useState(false)
  const browserRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  /** ドラッグ中の幅 (離すまでは保存しない) と、しまう予定の欄 */
  const [live, setLive] = useState<{
    sizes: Record<PaneId, number>
    closing: PaneId | null
  } | null>(null)
  const [newFolder, setNewFolder] = useState<string | null>(null)
  const [organizing, setOrganizing] = useState(false)
  const termHandle = useRef<TerminalHandle | null>(null)
  const cutPaths = useCutPaths()

  /* ---------- 選択 (複数選択) ---------- */
  const [sel, setSel] = useState<string[]>([])
  const [anchor, setAnchor] = useState<string | null>(null)
  const selSet = useMemo(() => new Set(sel), [sel])

  /** ターミナルを (まだなら裏で) 起動し、使えるようになるまで待つ */
  const ensureTerminal = async (): Promise<TerminalHandle> => {
    setTermMounted(true)
    for (let i = 0; i < 200; i++) {
      if (termHandle.current) return termHandle.current
      await new Promise((r) => setTimeout(r, 100))
    }
    throw new Error('ターミナルを起動できませんでした。ターミナルタブを開いて確認してください')
  }

  const shownPanes = visiblePanes(p.layout)
  const sizes = live?.sizes ?? p.layout.sizes
  const collapse = (id: PaneId): void => p.onLayout(hidePane(p.layout, id))
  const canCollapse = shownPanes.length > 1

  /** 欄の間のつまみをドラッグして幅を変える (細くしきって離すと、その欄をしまう) */
  const startResize = (
    e: React.PointerEvent<HTMLDivElement>,
    left: PaneId,
    right: PaneId
  ): void => {
    const el = browserRef.current
    if (!el || e.button !== 0) return
    e.preventDefault()
    const handle = e.currentTarget
    handle.setPointerCapture(e.pointerId)
    const avail = el.clientWidth - (shownPanes.length - 1) * SPLIT
    const total = shownPanes.reduce((n, id) => n + p.layout.sizes[id], 0) || 1
    const px = { tree: 0, list: 0, panel: 0 }
    for (const id of shownPanes) px[id] = (p.layout.sizes[id] / total) * avail
    const pair = px[left] + px[right]
    const startX = e.clientX
    const toWeights = (v: Record<PaneId, number>): Record<PaneId, number> => ({
      tree: v.tree / avail,
      list: v.list / avail,
      panel: v.panel / avail
    })
    let cur = px
    let closing: PaneId | null = null
    document.body.classList.add('resizing')
    handle.classList.add('dragging')

    const move = (ev: PointerEvent): void => {
      const l = Math.min(Math.max(px[left] + ev.clientX - startX, FLOOR), pair - FLOOR)
      const r = pair - l
      closing = l < CLOSE_AT ? left : r < CLOSE_AT ? right : null
      cur = { ...px, [left]: l, [right]: r }
      setLive({ sizes: toWeights(cur), closing })
    }
    const up = (): void => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
      handle.removeEventListener('pointercancel', up)
      document.body.classList.remove('resizing')
      handle.classList.remove('dragging')
      const next = { hidden: p.layout.hidden, sizes: toWeights(cur) }
      p.onLayout(closing ? hidePane(next, closing) : next)
      setLive(null)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up)
    handle.addEventListener('pointercancel', up)
  }

  /** id の右側に、次の表示中の欄との間のつまみを置く */
  const splitterAfter = (id: PaneId): React.ReactNode => {
    const i = shownPanes.indexOf(id)
    if (i < 0 || i === shownPanes.length - 1) return null
    const next = shownPanes[i + 1]
    return (
      <div
        className="splitter"
        onPointerDown={(e) => startResize(e, id, next)}
        title="ドラッグで幅を変更（端まで寄せて離すと欄をしまいます）"
      >
        <span />
      </div>
    )
  }

  const paneProps = (id: PaneId): { className: string; style: React.CSSProperties } => ({
    className: `pane ${p.layout.hidden.includes(id) ? 'pane-hidden' : ''} ${live?.closing === id ? 'pane-closing' : ''}`,
    style: { flex: `${sizes[id]} 1 0px` }
  })

  // プロジェクトのフォルダに入ったら、そのタブを出す (ターミナル・Git を使っているときはそのまま)
  const extraKey = p.extraPanel?.key ?? null
  useEffect(() => {
    if (extraKey) setPanel((cur) => (cur === 'preview' ? 'extra' : cur))
    else {
      setPanel((cur) => (cur === 'extra' ? 'preview' : cur))
      setBackPanel((b) => (b === 'extra' ? 'preview' : b))
    }
  }, [extraKey])

  const termModeRef = useRef(termMode)
  useLayoutEffect(() => {
    termModeRef.current = termMode
  })
  // コマンド画面から送られたらターミナルを開く
  const { terminalInject } = p
  useEffect(() => {
    if (!terminalInject) return
    setTermMounted(true)
    if (termModeRef.current === 'tab') setPanel('terminal')
    else setTermDocked(true)
  }, [terminalInject])

  // 丸ボタンから送られた機能
  const { action } = p
  const layoutRef = useRef(p.layout)
  const onLayoutRef = useRef(p.onLayout)
  useLayoutEffect(() => {
    layoutRef.current = p.layout
    onLayoutRef.current = p.onLayout
  })
  useEffect(() => {
    if (!action) return
    if (action.id === 'git') {
      setPanel((cur) => {
        if (cur !== 'git') setBackPanel(cur === 'extra' || cur === 'terminal' ? cur : 'preview')
        return 'git'
      })
      setGitMounted(true)
      // プレビューの欄をしまっていたら戻す
      if (layoutRef.current.hidden.includes('panel'))
        onLayoutRef.current(restorePane(layoutRef.current, 'panel'))
    } else if (action.id === 'organize') setOrganizing(true)
  }, [action])

  /* ---------- フォルダ内容の読み込み・自動更新 ---------- */

  const { currentDir, refreshKey, refresh } = st
  useEffect(() => {
    if (!currentDir) return
    let alive = true
    setLoading(true)
    const job = recursive
      ? window.api.scanDir(currentDir).then((r) => {
          if (alive) setTruncated(r.truncated)
          return r.entries
        })
      : window.api.listDir(currentDir).then((r) => {
          if (alive) setTruncated(false)
          return r
        })
    job
      .then((list) => alive && setEntries(list))
      .catch((e) => {
        if (alive) {
          setEntries([])
          toast('error', `フォルダを読み込めません: ${errorMessage(e)}`)
        }
      })
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [currentDir, recursive, refreshKey, toast])

  // 開いているフォルダが変わったら自動で読み直す (更新ボタンは不要)
  useEffect(() => {
    if (!currentDir) return
    window.api.watchDir(watchId, currentDir, recursive)
    const off = window.api.onDirChanged((id) => id === watchId && refresh())
    return () => {
      off()
      window.api.unwatchDir(watchId)
    }
  }, [currentDir, recursive, watchId, refresh])

  // フォルダを移ったら選択を外す
  useEffect(() => {
    setSel([])
    setAnchor(null)
  }, [currentDir])

  // カテゴリに該当するファイルだけを対象にする
  const files = useMemo(
    () => entries.filter((e) => !e.isDir && categoryOf(e.ext, p.categories, e.name)),
    [entries, p.categories]
  )
  const folders = useMemo(
    () => (recursive ? [] : entries.filter((e) => e.isDir)),
    [entries, recursive]
  )

  const counts = useMemo(() => {
    const m = new Map<string, number>()
    for (const f of files) {
      const c = categoryOf(f.ext, p.categories, f.name)!
      m.set(c.id, (m.get(c.id) ?? 0) + 1)
    }
    return m
  }, [files, p.categories])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = files.filter((f) => {
      if (tags.size && !tags.has(categoryOf(f.ext, p.categories, f.name)!.id)) return false
      if (q && !f.name.toLowerCase().includes(q) && !(f.rel ?? '').toLowerCase().includes(q))
        return false
      return true
    })
    list.sort((a, b) => {
      if (sort === 'mtime') return b.mtime - a.mtime
      if (sort === 'size') return b.size - a.size
      return a.name.localeCompare(b.name, 'ja', { numeric: true })
    })
    return list
  }, [files, tags, query, sort, p.categories])

  const { onVisibleFilesChange } = p
  useEffect(() => {
    onVisibleFilesChange?.(visible)
  }, [visible, onVisibleFilesChange])

  const visibleFolders = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? folders.filter((f) => f.name.toLowerCase().includes(q)) : folders
  }, [folders, query])

  /** 一覧の並び (フォルダ → ファイル) */
  const rows = useMemo(() => [...visibleFolders, ...visible], [visibleFolders, visible])
  const selectedEntries = useMemo(() => rows.filter((r) => selSet.has(r.path)), [rows, selSet])

  const { onSelectionChange } = p
  useEffect(() => {
    onSelectionChange?.(selectedEntries)
  }, [selectedEntries, onSelectionChange])

  const toggleTag = (id: string): void =>
    setTags((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  /* ---------- ファイル操作 ---------- */

  const [menu, setMenu] = useState<{ x: number; y: number; entry: FsEntry | null } | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [renameText, setRenameText] = useState('')
  const [moving, setMoving] = useState<FsEntry[] | null>(null)
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  const [busyOp, setBusyOp] = useState<string | null>(null)

  /** 操作したものが選択中なら、選択を付け替える (null なら選択を外す) */
  const followSelection = (oldPath: string, newPath: string | null): void => {
    const s = st.selected
    if (s && s.path === oldPath)
      st.setSelected(newPath ? { ...s, path: newPath, name: basename(newPath) } : null)
  }

  const label = (items: { name: string }[]): string =>
    items.length === 1 ? `「${items[0].name}」` : `${items.length} 件`

  const select = (
    e: FsEntry,
    ev?: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }
  ): void => {
    const additive = ev && (ev.ctrlKey || (isMac && ev.metaKey))
    if (ev?.shiftKey && anchor) {
      const a = rows.findIndex((r) => r.path === anchor)
      const b = rows.findIndex((r) => r.path === e.path)
      if (a >= 0 && b >= 0) {
        const range = rows.slice(Math.min(a, b), Math.max(a, b) + 1).map((r) => r.path)
        setSel(additive ? [...new Set([...sel, ...range])] : range)
      }
    } else if (additive) {
      setSel((s) => (s.includes(e.path) ? s.filter((x) => x !== e.path) : [...s, e.path]))
      setAnchor(e.path)
    } else {
      setSel([e.path])
      setAnchor(e.path)
    }
    if (!e.isDir) {
      st.setSelected(e)
      setPanel((cur) => (cur === 'git' ? cur : 'preview'))
    }
  }

  const open = (e: FsEntry): void => {
    if (e.isDir) st.setCurrentDir(e.path)
    else window.api.openPath(e.path).catch((err) => toast('error', errorMessage(err)))
  }

  const startRename = (e: FsEntry): void => {
    setRenaming(e.path)
    setRenameText(e.name)
  }
  const commitRename = async (e: FsEntry): Promise<void> => {
    const name = renameText.trim()
    setRenaming(null)
    if (!name || name === e.name) return
    try {
      const np = await window.api.rename(e.path, name)
      toast('success', `「${name}」に名前を変更しました`)
      followSelection(e.path, np)
      setSel([np])
      pushUndo({
        label: '名前の変更',
        undo: async () => {
          await window.api.rename(np, e.name)
        }
      })
      refresh()
    } catch (err) {
      toast('error', `名前を変更できませんでした: ${errorMessage(err)}`)
    }
  }

  const trash = async (items: FsEntry[]): Promise<void> => {
    if (!items.length) return
    if (
      !(await ask({
        title: `${label(items)}を${TRASH_NAME}に移動しますか？`,
        message: `${TRASH_NAME}から元に戻せます`,
        okLabel: `${TRASH_NAME}へ移動`,
        danger: true
      }))
    )
      return
    try {
      await window.api.trash(items.map((i) => i.path))
      toast('success', `${label(items)}を${TRASH_NAME}に移動しました`)
      items.forEach((i) => followSelection(i.path, null))
      setSel([])
      refresh()
    } catch (err) {
      toast('error', `削除できませんでした: ${errorMessage(err)}`)
    }
  }

  const moveTo = async (paths: string[], dest: string): Promise<void> => {
    const items = paths.filter((x) => !samePath(x, dest) && !samePath(parentDir(x), dest))
    if (!items.length) return
    try {
      const moved = await window.api.move(items, dest)
      items.forEach((x, k) => followSelection(x, moved[k]))
      toast(
        'success',
        `${label(items.map((x) => ({ name: basename(x) })))}を「${basename(dest) || dest}」に移動しました`
      )
      pushUndo({
        label: '移動',
        undo: async () => {
          await window.api.movePairs(moved.map((m, k) => ({ from: m, to: items[k] })))
        }
      })
      refresh()
    } catch (err) {
      toast('error', `移動できませんでした: ${errorMessage(err)}`)
    }
  }

  const copyTo = async (paths: string[], dest: string): Promise<void> => {
    if (!paths.length) return
    setBusyOp('コピー')
    try {
      const copied = await window.api.copy(paths, dest)
      toast('success', `${label(paths.map((x) => ({ name: basename(x) })))}をコピーしました`)
      pushUndo({ label: 'コピー', undo: () => window.api.trash(copied) })
      if (samePath(dest, currentDir)) setSel(copied)
      refresh()
    } catch (err) {
      toast('error', `コピーできませんでした: ${errorMessage(err)}`)
    } finally {
      setBusyOp(null)
    }
  }

  const clipCopy = (items: FsEntry[], cut: boolean): void => {
    if (!items.length) return
    setFileClip({ paths: items.map((i) => i.path), cut })
    toast('info', `${label(items)}を${cut ? '切り取り' : 'コピー'}しました`)
  }

  const paste = async (dest = currentDir): Promise<void> => {
    const src = await readPasteSource()
    if (!src || !src.paths.length) {
      toast('info', '貼り付けるファイルがありません')
      return
    }
    if (src.cut) {
      await moveTo(src.paths, dest)
      setFileClip(null)
    } else await copyTo(src.paths, dest)
  }

  const undo = async (): Promise<void> => {
    try {
      const l = await popUndo()
      if (l) {
        toast('success', `「${l}」を元に戻しました`)
        refresh()
      } else toast('info', '元に戻せる操作はありません')
    } catch (err) {
      toast('error', `元に戻せませんでした: ${errorMessage(err)}`)
    }
  }

  const createFolder = async (): Promise<void> => {
    const name = newFolder?.trim()
    if (!name) return setNewFolder(null)
    try {
      const path = await window.api.createFolder(currentDir, name)
      setNewFolder(null)
      toast('success', `フォルダ「${name}」を作成しました`)
      pushUndo({ label: 'フォルダの作成', undo: () => window.api.trash([path]) })
      refresh()
      setSel([path])
    } catch (e) {
      toast('error', errorMessage(e))
    }
  }

  const runOp = async (
    opLabel: string,
    fn: () => Promise<string>,
    done: (r: string) => string
  ): Promise<void> => {
    setBusyOp(opLabel)
    try {
      const r = await fn()
      toast('success', done(r))
      refresh()
    } catch (err) {
      toast('error', `${opLabel}できませんでした: ${errorMessage(err)}`)
    } finally {
      setBusyOp(null)
    }
  }

  /** 操作の対象 (右クリックしたものが選択に含まれていれば選択全体) */
  const targetsFor = (e: FsEntry): FsEntry[] =>
    selSet.has(e.path) && selectedEntries.length > 1 ? selectedEntries : [e]

  const menuItems = (e: FsEntry | null): MenuEntry[] => {
    if (!e)
      return [
        {
          label: '貼り付け',
          icon: <ClipboardPaste size={15} />,
          hint: kh('paste'),
          onClick: () => paste()
        },
        {
          label: '新しいフォルダ',
          icon: <FolderPlus size={15} />,
          hint: kh('newFolder'),
          onClick: () => setNewFolder('')
        },
        { label: '元に戻す', icon: <Undo2 size={15} />, hint: kh('undo'), onClick: undo },
        null,
        {
          label: REVEAL_LABEL,
          icon: <FolderSearch size={15} />,
          onClick: () => window.api.openPath(currentDir)
        }
      ]
    const items = targetsFor(e)
    const multi = items.length > 1
    const isArchive = !e.isDir && ARCHIVE_EXTS.includes(e.ext)
    return [
      ...(multi
        ? []
        : [
            e.isDir
              ? {
                  label: '開く',
                  icon: <FolderOpen size={15} />,
                  onClick: () => st.setCurrentDir(e.path)
                }
              : {
                  label: '既定のアプリで開く',
                  icon: <ExternalLink size={15} />,
                  onClick: () => window.api.openPath(e.path)
                },
            ...(e.isDir
              ? [
                  {
                    label: '新しいタブで開く',
                    icon: <Plus size={15} />,
                    onClick: () => st.newTab(e.path)
                  },
                  {
                    label: isFavorite(e.path, places) ? '★ から外す' : '★ に追加',
                    icon: <Star size={15} />,
                    onClick: () => toggleFavorite(e.path)
                  }
                ]
              : []),
            {
              label: REVEAL_LABEL,
              icon: <FolderSearch size={15} />,
              onClick: () => window.api.revealInFolder(e.path)
            }
          ]),
      null,
      {
        label: multi ? `${items.length} 件をコピー` : 'コピー',
        icon: <Copy size={15} />,
        hint: kh('copy'),
        onClick: () => clipCopy(items, false)
      },
      {
        label: '切り取り',
        icon: <Scissors size={15} />,
        hint: kh('cut'),
        onClick: () => clipCopy(items, true)
      },
      ...(e.isDir && !multi
        ? [
            {
              label: 'このフォルダに貼り付け',
              icon: <ClipboardPaste size={15} />,
              onClick: () => paste(e.path)
            }
          ]
        : []),
      {
        label: '複製',
        icon: <CopyPlus size={15} />,
        hint: kh('duplicate'),
        onClick: () =>
          copyTo(
            items.map((i) => i.path),
            parentDir(e.path)
          )
      },
      null,
      ...(multi
        ? []
        : [
            {
              label: '名前を変更',
              icon: <Pencil size={15} />,
              hint: kh('rename'),
              onClick: () => startRename(e)
            }
          ]),
      { label: '移動…', icon: <FolderInput size={15} />, onClick: () => setMoving(items) },
      ...(isArchive && !multi
        ? [
            {
              label: 'ここに展開',
              icon: <FolderOutput size={15} />,
              onClick: () =>
                runOp(
                  '展開',
                  () => window.api.extract(e.path),
                  (d) => `「${basename(d)}」に展開しました`
                )
            }
          ]
        : [
            {
              label: 'zip に圧縮',
              icon: <Package size={15} />,
              onClick: () =>
                runOp(
                  '圧縮',
                  () => window.api.compress(items.map((i) => i.path)),
                  (z) => `「${basename(z)}」を作成しました`
                )
            }
          ]),
      {
        label: 'パスをコピー',
        icon: <Link2 size={15} />,
        onClick: () => {
          navigator.clipboard.writeText(items.map((i) => i.path).join('\n'))
          toast('info', 'パスをコピーしました')
        }
      },
      null,
      {
        label: `${TRASH_NAME}に移動`,
        icon: <Trash2 size={15} />,
        hint: kh('trash'),
        danger: true,
        onClick: () => trash(items)
      }
    ]
  }
  const openMenu = (ev: React.MouseEvent, e: FsEntry | null): void => {
    ev.preventDefault()
    ev.stopPropagation()
    if (e && !selSet.has(e.path)) select(e)
    setMenu({ x: ev.clientX, y: ev.clientY, entry: e })
  }

  /* ---------- キー操作 ---------- */

  const focusRow = (path: string): void => {
    requestAnimationFrame(() => {
      const el = listRef.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`)
      el?.focus()
      el?.scrollIntoView({ block: 'nearest' })
    })
  }

  const [editingPath, setEditingPath] = useState<string | null>(null)
  /** 上のフォルダへ (起点より上にも行ける。ドライブの一番上ならホームへ) */
  const up = (): void => {
    if (!currentDir) return
    const parent = parentDir(currentDir)
    if (!parent || samePath(parent, currentDir)) st.goHome()
    else st.setCurrentDir(parent)
  }

  // 画面全体のショートカット (入力欄・ターミナルの中では効かない)
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {})
  useLayoutEffect(() => {
    keyRef.current = (e: KeyboardEvent): void => {
      if (!p.active || renaming) return
      const c = comboOf(e)
      if (!c) return
      const is = (id: CommandId): boolean => keys[id] === c
      const run = (fn: () => void): void => {
        e.preventDefault()
        fn()
      }
      // タブ・履歴は入力中やホームでも使えるようにする
      if (is('newTab')) return run(() => st.newTab())
      if (is('dupTab')) return run(st.duplicateTab)
      if (is('closeTab')) return run(() => st.closeTab(st.activeTab))
      if (is('nextTab') || is('prevTab'))
        return run(() => {
          const i = st.tabs.findIndex((t) => t.id === st.activeTab)
          const n = st.tabs.length
          st.switchTab(st.tabs[(i + (is('prevTab') ? n - 1 : 1)) % n].id)
        })
      if (is('back')) return run(st.back)
      if (is('forward')) return run(st.forward)
      if (is('home')) return run(st.goHome)
      if (st.isHome) {
        if (c === 'Backspace' && !isEditable(e.target)) run(st.back)
        return
      }
      if (is('address')) return run(() => setEditingPath(currentDir))
      if (is('find')) return run(() => searchRef.current?.focus())
      if (isEditable(e.target)) return
      if (is('up')) return run(up)
      if (is('favorite'))
        return run(() =>
          toast('success', toggleFavorite(currentDir) ? '★ に追加しました' : '★ から外しました')
        )
      const focus = rows.find((r) => r.path === (sel[sel.length - 1] ?? ''))
      // プレビューなどで文字を選んでいるときは、ファイルではなく文字のコピー (ブラウザに任せる)
      const textSel = window.getSelection()
      const selectingText =
        !!textSel &&
        !textSel.isCollapsed &&
        textSel.toString().trim() !== '' &&
        !listRef.current?.contains(textSel.anchorNode)
      if (selectingText && (is('copy') || is('cut') || is('selectAll'))) return
      if (is('selectAll')) return run(() => setSel(rows.map((r) => r.path)))
      if (is('copy')) return run(() => clipCopy(selectedEntries, false))
      if (is('cut')) return run(() => clipCopy(selectedEntries, true))
      if (is('paste')) return run(paste)
      if (is('duplicate'))
        return run(() => {
          if (selectedEntries.length)
            copyTo(
              selectedEntries.map((s) => s.path),
              currentDir
            )
        })
      if (is('undo')) return run(undo)
      if (is('newFolder')) return run(() => setNewFolder(''))
      if (is('refresh')) return run(refresh)
      if (is('rename')) {
        if (focus) run(() => startRename(focus))
        return
      }
      if (is('trash')) {
        if (selectedEntries.length) run(() => trash(selectedEntries))
        return
      }
      const k = e.key
      if (k === 'Backspace') run(st.back)
      else if (k === 'Enter' && focus) run(() => open(focus))
      else if (k === 'Escape') setSel([])
      else if ((k === 'ArrowDown' || k === 'ArrowUp') && rows.length) {
        e.preventDefault()
        const i = focus ? rows.indexOf(focus) : -1
        const next = rows[Math.max(0, Math.min(rows.length - 1, i + (k === 'ArrowDown' ? 1 : -1)))]
        select(next, { ctrlKey: false, metaKey: false, shiftKey: e.shiftKey })
        if (!e.shiftKey) setAnchor(next.path)
        focusRow(next.path)
      }
    }
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => keyRef.current(e)
    // マウスの「戻る / 進む」ボタン
    const onMouse = (e: MouseEvent): void => {
      if (!p.active) return
      if (e.button === 3) st.back()
      if (e.button === 4) st.forward()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('mouseup', onMouse)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mouseup', onMouse)
    }
  }, [p.active, st])

  /* ---------- ドラッグ & ドロップ (アプリの外とも) ---------- */

  const dragProps = (
    e: FsEntry
  ): React.HTMLAttributes<HTMLDivElement> & { draggable: boolean } => ({
    draggable: renaming !== e.path,
    onDragStart: (ev) => {
      // OS のドラッグにする (エクスプローラー・デスクトップ・メールなどにも落とせる)
      ev.preventDefault()
      const paths = selSet.has(e.path) ? selectedEntries.map((s) => s.path) : [e.path]
      if (!selSet.has(e.path)) select(e)
      draggingOut = paths
      window.api.startDrag(paths)
      setTimeout(() => (draggingOut = null), 60_000)
    }
  })
  const dropProps = (dir: string): React.HTMLAttributes<HTMLDivElement> => ({
    onDragOver: (ev) => {
      if (!ev.dataTransfer.types.includes('Files')) return
      ev.preventDefault()
      ev.stopPropagation()
      const internal = !!draggingOut
      const copy = internal ? ev.ctrlKey || ev.altKey : !ev.shiftKey
      ev.dataTransfer.dropEffect = copy ? 'copy' : 'move'
      setDropTarget(dir)
    },
    onDragLeave: () => setDropTarget((d) => (d === dir ? null : d)),
    onDrop: (ev) => {
      setDropTarget(null)
      if (!ev.dataTransfer.files.length) return
      ev.preventDefault()
      ev.stopPropagation()
      const paths = Array.from(ev.dataTransfer.files)
        .map((f) => window.api.pathForFile(f))
        .filter(Boolean)
      const internal = !!draggingOut && paths.every((x) => draggingOut!.some((d) => samePath(d, x)))
      draggingOut = null
      const copy = internal ? ev.ctrlKey || ev.altKey : !ev.shiftKey
      if (copy) copyTo(paths, dir)
      else moveTo(paths, dir)
    }
  })

  const renameInput = (e: FsEntry): React.JSX.Element => (
    <input
      className="input rename-input"
      autoFocus
      value={renameText}
      onChange={(ev) => setRenameText(ev.target.value)}
      onClick={(ev) => ev.stopPropagation()}
      onFocus={(ev) => {
        // 拡張子の前までを選んだ状態にする
        const dot = e.isDir ? -1 : e.name.lastIndexOf('.')
        ev.currentTarget.setSelectionRange(0, dot > 0 ? dot : e.name.length)
      }}
      onKeyDown={(ev) => {
        ev.stopPropagation()
        if (ev.key === 'Enter') commitRename(e)
        if (ev.key === 'Escape') setRenaming(null)
      }}
      onBlur={() => commitRename(e)}
    />
  )

  // パンくずリスト (ドライブから。起点より上を押すと、そこが新しい起点になる)
  const crumbs = useMemo(() => {
    if (!currentDir) return []
    const sep = sepOf(currentDir)
    const parts = currentDir.split(/[\\/]/).filter(Boolean)
    const out: { name: string; path: string }[] = []
    let acc = ''
    if (sep === '/') out.push({ name: '/', path: '/' })
    parts.forEach((part, i) => {
      acc = i === 0 && sep === '\\' ? part + sep : (acc.endsWith(sep) ? acc : acc + sep) + part
      if (sep === '/' && i === 0) acc = '/' + part
      out.push({ name: part, path: acc })
    })
    return out
  }, [currentDir])

  const goPath = async (raw: string): Promise<void> => {
    const path = raw.trim().replace(/^"|"$/g, '')
    setEditingPath(null)
    if (!path || samePath(path, currentDir)) return
    try {
      if (!(await window.api.exists(path))) throw new Error('見つかりません')
      const list = await window.api.listDir(path).catch(() => null)
      if (!list) {
        // ファイルなら、そのフォルダを開いて選ぶ
        const dir = parentDir(path)
        st.setCurrentDir(dir)
        const f = (await window.api.listDir(dir).catch(() => [])).find((x) =>
          samePath(x.path, path)
        )
        if (f) st.setSelected(f)
        return
      }
      st.setCurrentDir(path)
    } catch (e) {
      toast('error', `開けません: ${errorMessage(e)}`)
    }
  }

  // タブ (ウィンドウのタイトルバーも兼ねる: 空いている所をドラッグでウィンドウを動かせる)
  const tabbar = (
    <div className="tabbar app-drag">
      <span className="page-title">{p.title}</span>
      <div className="tabs-strip">
        {st.tabs.map((t) => (
          <div
            key={t.id}
            className={`ftab ${t.id === st.activeTab ? 'active' : ''}`}
            onClick={() => st.switchTab(t.id)}
            onAuxClick={(e) => e.button === 1 && st.closeTab(t.id)}
            title={t.dir || 'ホーム'}
          >
            {t.dir ? <Folder size={13} /> : <HomeIcon size={13} />}
            <span>{t.dir ? basename(t.dir) || t.dir : 'ホーム'}</span>
            {(st.tabs.length > 1 || t.dir) && (
              <button
                className="ftab-close"
                onClick={(e) => {
                  e.stopPropagation()
                  st.closeTab(t.id)
                }}
                title={`タブを閉じる (${kh('closeTab')})`}
              >
                <X size={12} />
              </button>
            )}
          </div>
        ))}
        <button
          className="ftab-add"
          onClick={() => st.newTab()}
          title={`新しいタブ (${kh('newTab')}) ／ 今のタブを複製 (${kh('dupTab')})`}
        >
          <Plus size={14} />
        </button>
      </div>
    </div>
  )

  if (st.isHome) {
    return (
      <div className="page">
        {tabbar}
        <Home page={p.page} state={st} active={p.active} />
      </div>
    )
  }

  const rowProps = (
    f: FsEntry
  ): React.HTMLAttributes<HTMLDivElement> & Record<string, unknown> => ({
    role: 'button',
    tabIndex: 0,
    'data-path': f.path,
    'aria-selected': selSet.has(f.path),
    onClick: (ev: React.MouseEvent) => {
      if (renaming === f.path) return
      select(f, ev)
    },
    onDoubleClick: () => renaming !== f.path && open(f),
    onContextMenu: (ev: React.MouseEvent) => openMenu(ev, f)
  })
  const rowClass = (f: FsEntry, extra = ''): string =>
    `file-row ${extra} ${selSet.has(f.path) ? 'selected' : ''} ${
      st.selected?.path === f.path ? 'focused' : ''
    } ${cutPaths.has(f.path) ? 'is-cut' : ''} ${dropTarget === f.path ? 'drop-target' : ''}`

  return (
    <div className="page">
      {tabbar}
      {peek.view}

      {/* アドレスバー・検索 */}
      <div className="toolbar">
        <div className="nav-buttons">
          <button
            className="btn-icon small ghost"
            disabled={!st.canBack}
            onClick={st.back}
            title={`戻る (${kh('back')})`}
          >
            <ChevronLeft size={16} />
          </button>
          <button
            className="btn-icon small ghost"
            disabled={!st.canForward}
            onClick={st.forward}
            title={`進む (${kh('forward')})`}
          >
            <ChevronRight size={16} />
          </button>
          <button
            className="btn-icon small ghost"
            onClick={up}
            title={`上のフォルダへ (${kh('up')})`}
          >
            <ArrowUp size={15} />
          </button>
          <button
            className="btn-icon small ghost"
            onClick={st.goHome}
            title={`ホーム (${kh('home')})`}
          >
            <HomeIcon size={15} />
          </button>
        </div>
        {editingPath !== null ? (
          <input
            className="address-input"
            autoFocus
            value={editingPath}
            onChange={(e) => setEditingPath(e.target.value)}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={() => setEditingPath(null)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') goPath(editingPath)
              if (e.key === 'Escape') setEditingPath(null)
            }}
          />
        ) : (
          <div
            className="address"
            onClick={(e) => e.target === e.currentTarget && setEditingPath(currentDir)}
            title={`クリックでパスを入力 (${kh('address')})`}
          >
            {crumbs.map((c, i) => (
              <span key={c.path} className="crumb-wrap" {...dropProps(c.path)}>
                {i > 0 && <ChevronRight size={12} className="crumb-sep" />}
                <button
                  className={`crumb ${dropTarget === c.path ? 'drop-target' : ''}`}
                  onClick={() => st.setCurrentDir(c.path)}
                >
                  {c.name}
                </button>
              </span>
            ))}
            {loading && <RefreshCw size={12} className="spin address-spin" />}
          </div>
        )}
        <button
          className={`btn-icon small ghost fav-btn ${isFavorite(currentDir, places) ? 'on' : ''}`}
          onClick={() => toggleFavorite(currentDir)}
          title={`${isFavorite(currentDir, places) ? '★ から外す' : '★ に追加'} (${kh('favorite')})`}
        >
          <Star size={15} fill={isFavorite(currentDir, places) ? 'currentColor' : 'none'} />
        </button>
        <div className="search">
          <Search size={14} />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
            placeholder="ファイル名で検索"
          />
          {query && (
            <button className="search-clear" onClick={() => setQuery('')}>
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      <div className="tags">
        <button
          className={`tag ${tags.size === 0 ? 'active' : ''}`}
          onClick={() => setTags(new Set())}
        >
          すべて <span className="tag-count">{files.length}</span>
        </button>
        {p.categories.map((c) => {
          const n = counts.get(c.id) ?? 0
          if (n === 0 && !tags.has(c.id)) return null
          return (
            <button
              key={c.id}
              className={`tag ${tags.has(c.id) ? 'active' : ''}`}
              onClick={() => toggleTag(c.id)}
            >
              <span className="dot" style={{ background: c.color }} />
              {c.label} <span className="tag-count">{n}</span>
            </button>
          )
        })}
      </div>

      <div className={`browser panes ${live ? 'is-resizing' : ''}`} ref={browserRef}>
        <section {...paneProps('tree')} data-pane="tree">
          <div className="card tree-card">
            <div className="card-title row">
              <span>フォルダ</span>
              <CollapseButton disabled={!canCollapse} onClick={() => collapse('tree')} />
            </div>
            {places.favorites.length > 0 && (
              <div className="fav-list">
                {places.favorites.map((f) => (
                  <div
                    key={f}
                    className={`fav-row ${samePath(f, currentDir) ? 'selected' : ''} ${
                      dropTarget === f ? 'drop-target' : ''
                    }`}
                    onClick={() => st.openFolder(f)}
                    title={f}
                    {...dropProps(f)}
                  >
                    <Star size={13} fill="currentColor" />
                    <span>{basename(f) || f}</span>
                  </div>
                ))}
              </div>
            )}
            <FolderTree
              root={p.rootDir ?? currentDir}
              current={currentDir}
              onSelect={st.setCurrentDir}
              refreshKey={refreshKey}
              dropTarget={dropTarget}
              dropProps={dropProps}
            />
          </div>
        </section>
        {splitterAfter('tree')}

        <section {...paneProps('list')} data-pane="list">
          <div className="card list-card">
            <div className="list-head">
              <span className="list-count">
                {selectedEntries.length > 0
                  ? `${selectedEntries.length} 件を選択`
                  : `${visibleFolders.length + visible.length} 項目`}
              </span>
              <div className="list-options">
                <label
                  className={`chip-toggle ${recursive ? 'on' : ''}`}
                  title="サブフォルダ内のファイルもまとめて表示"
                >
                  <input
                    type="checkbox"
                    checked={recursive}
                    onChange={(e) => setRecursive(e.target.checked)}
                  />
                  <Layers size={13} /> <span className="opt-label">サブフォルダも</span>
                </label>
                <select
                  className="select"
                  value={sort}
                  onChange={(e) => setSort(e.target.value as SortKey)}
                >
                  <option value="name">名前順</option>
                  <option value="mtime">更新日順</option>
                  <option value="size">サイズ順</option>
                </select>
                <button
                  className="btn-icon small ghost"
                  onClick={() => setNewFolder('')}
                  title={`新しいフォルダ (${kh('newFolder')})`}
                >
                  <FolderPlus size={15} />
                </button>
                <CollapseButton disabled={!canCollapse} onClick={() => collapse('list')} />
              </div>
            </div>

            {newFolder !== null && (
              <div className="inline-form">
                <FolderPlus size={15} />
                <input
                  className="input"
                  autoFocus
                  value={newFolder}
                  placeholder={`「${basename(currentDir)}」の中に作るフォルダ名`}
                  onChange={(e) => setNewFolder(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) createFolder()
                    if (e.key === 'Escape') {
                      e.stopPropagation()
                      setNewFolder(null)
                    }
                  }}
                />
                <button className="btn small btn-primary" onClick={createFolder}>
                  作成
                </button>
                <button className="btn small" onClick={() => setNewFolder(null)}>
                  キャンセル
                </button>
              </div>
            )}

            <div
              className={`file-list ${dropTarget === currentDir ? 'drop-into' : ''}`}
              ref={listRef}
              onContextMenu={(ev) => openMenu(ev, null)}
              onClick={(ev) => ev.target === ev.currentTarget && setSel([])}
              {...dropProps(currentDir)}
            >
              {visibleFolders.map((f) => (
                <div
                  key={f.path}
                  className={rowClass(f, 'folder')}
                  {...rowProps(f)}
                  {...dragProps(f)}
                  {...dropProps(f.path)}
                  {...peek.bind(f)}
                >
                  <span className="file-icon folder-icon">
                    <Folder size={16} />
                  </span>
                  <span className="file-main">
                    {renaming === f.path ? (
                      renameInput(f)
                    ) : (
                      <span className="file-name">{f.name}</span>
                    )}
                  </span>
                  <span className="file-meta">{formatDate(f.mtime)}</span>
                  <span
                    role="button"
                    className="row-more"
                    title="操作メニュー"
                    onClick={(ev) => openMenu(ev, f)}
                  >
                    <MoreHorizontal size={15} />
                  </span>
                </div>
              ))}
              {visible.map((f) => {
                const c = categoryOf(f.ext, p.categories, f.name)
                return (
                  <div key={f.path} className={rowClass(f)} {...rowProps(f)} {...dragProps(f)}>
                    <span className="file-icon" style={{ color: c?.color }}>
                      {fileIcon(c)}
                    </span>
                    <span className="file-main">
                      {renaming === f.path ? (
                        renameInput(f)
                      ) : (
                        <span className="file-name">{f.name}</span>
                      )}
                      {f.rel ? <span className="file-rel">{f.rel}</span> : null}
                    </span>
                    <span className="file-meta">
                      {formatSize(f.size)}
                      <br />
                      {formatDate(f.mtime)}
                    </span>
                    <span
                      role="button"
                      className="row-more"
                      title="操作メニュー（右クリックでも開けます）"
                      onClick={(ev) => openMenu(ev, f)}
                    >
                      <MoreHorizontal size={15} />
                    </span>
                  </div>
                )
              })}
              {!loading && visible.length === 0 && visibleFolders.length === 0 && (
                <div className="empty">該当するファイルがありません</div>
              )}
              {truncated && (
                <div className="empty">ファイル数が多いため、先頭 5,000 件のみ表示しています</div>
              )}
            </div>
          </div>
        </section>
        {splitterAfter('list')}

        <section {...paneProps('panel')} data-pane="panel">
          <div className="card preview-card">
            <div className={`panel-tabs-row ${panel === 'git' ? 'hidden' : ''}`}>
              <div className="panel-tabs">
                <button
                  className={panel === 'preview' ? 'active' : ''}
                  onClick={() => setPanel('preview')}
                >
                  <Eye size={14} /> プレビュー
                </button>
                <button
                  className={panel === 'terminal' ? 'active' : termShown ? 'docked' : ''}
                  title={
                    termMode === 'tab'
                      ? 'ターミナル'
                      : termDocked
                        ? 'ターミナルをしまう（動き続けます）'
                        : termMode === 'pip'
                          ? 'ターミナルを小窓で出す'
                          : 'ターミナルをプレビューの下に出す'
                  }
                  onClick={() => {
                    if (panel === 'terminal') return
                    if (termMode !== 'tab' && termDocked) setTermDocked(false)
                    else openTerminal()
                  }}
                >
                  <SquareTerminal size={14} /> ターミナル
                </button>
                {p.extraPanel && (
                  <button
                    className={`extra-tab ${panel === 'extra' ? 'active' : ''}`}
                    onClick={() => setPanel('extra')}
                  >
                    {p.extraPanel.icon} {p.extraPanel.label}
                  </button>
                )}
              </div>
              <CollapseButton disabled={!canCollapse} onClick={() => collapse('panel')} />
            </div>
            <div className={`panel-body ${panel === 'preview' ? '' : 'hidden'}`}>
              {st.selected ? (
                p.renderPreview(st.selected)
              ) : (
                <div className="preview-empty">
                  {p.emptyIcon}
                  <p>ファイルを選択するとここに内容が表示されます</p>
                </div>
              )}
            </div>
            {p.extraPanel && (
              <div className={`panel-body ${panel === 'extra' ? '' : 'hidden'}`}>
                {p.extraPanel.node}
              </div>
            )}
            {/* 一度開いたターミナルは、プレビューに戻っても動き続けるよう残しておく */}
            {termMounted && (
              <TermDock mode={termView} shown={termShown}>
                <TerminalPanel
                  cwd={currentDir}
                  visible={termShown}
                  inject={terminalInject}
                  handleRef={termHandle}
                  mode={termView}
                  onMode={setTermMode}
                  onClose={() => setTermDocked(false)}
                />
              </TermDock>
            )}
            {gitMounted && (
              <div className={`panel-body ${panel === 'git' ? '' : 'hidden'}`}>
                <GitPanel
                  dir={currentDir}
                  active={panel === 'git'}
                  backLabel={
                    backPanel === 'terminal'
                      ? 'ターミナル'
                      : backPanel === 'extra'
                        ? (p.extraPanel?.label ?? 'プレビュー')
                        : 'プレビュー'
                  }
                  onBack={() => setPanel(backPanel)}
                  onChanged={refresh}
                  terminal={{
                    ensure: ensureTerminal,
                    show: () => {
                      setBackPanel('terminal')
                      setPanel('terminal')
                    }
                  }}
                  canCollapse={canCollapse}
                  onCollapse={() => collapse('panel')}
                />
              </div>
            )}
          </div>
        </section>
      </div>

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menuItems(menu.entry)}
          onClose={() => setMenu(null)}
        />
      )}
      {organizing && currentDir && (
        <OrganizeModal
          startDir={currentDir}
          rootDir={p.rootDir}
          onClose={() => setOrganizing(false)}
          onApplied={refresh}
        />
      )}
      {moving && p.rootDir && (
        <MoveDialog
          root={p.rootDir}
          targets={moving}
          initial={parentDir(moving[0].path)}
          onClose={() => setMoving(null)}
          onMove={(dest) => {
            const items = moving
            setMoving(null)
            moveTo(
              items.map((i) => i.path),
              dest
            )
          }}
        />
      )}
      {busyOp && (
        <div className="busy-toast">
          <RefreshCw size={14} className="spin" /> {busyOp}しています…
        </div>
      )}
    </div>
  )
}
