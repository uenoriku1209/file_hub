/**
 * フォルダにカーソルをしばらく当てると、中身を樹形図で見せる。
 * const peek = useFolderPeek(onOpen); <div {...peek.bind(entry)} /> … {peek.view}
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  File,
  Folder,
  FolderOpen,
  FolderTree,
  Loader2
} from 'lucide-react'
import type { FsEntry } from '../../../shared/types'
import { formatSize } from '../lib/format'

/** カーソルを当ててから出すまで (ミリ秒) */
const DELAY = 1500
/** 1 つのフォルダで見せる数 */
const LIMIT = 40
/** 最初から開いておく深さ */
const AUTO_DEPTH = 2
/** 最初から開いておくサブフォルダの数 */
const AUTO_DIRS = 6
const JUNK = new Set(['desktop.ini', 'thumbs.db', '.ds_store'])

interface Target {
  path: string
  name: string
  rect: DOMRect
}

interface DirState {
  entries?: FsEntry[]
  error?: string
}

const sortEntries = (list: FsEntry[]): FsEntry[] =>
  list
    .filter((e) => !JUNK.has(e.name.toLowerCase()))
    .sort((a, b) =>
      a.isDir !== b.isDir
        ? a.isDir
          ? -1
          : 1
        : a.name.localeCompare(b.name, 'ja', { numeric: true, sensitivity: 'base' })
    )

function Peek({
  target,
  onOpen,
  onEnter,
  onLeave
}: {
  target: Target
  onOpen: (path: string) => void
  onEnter: () => void
  onLeave: () => void
}): React.JSX.Element {
  const [dirs, setDirs] = useState<Record<string, DirState>>({})
  const [open, setOpen] = useState<Set<string>>(() => new Set([target.path]))
  const boxRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number }>(() => ({
    left: target.rect.right + 8,
    top: target.rect.top
  }))

  const load = useCallback(async (path: string): Promise<FsEntry[]> => {
    try {
      const entries = sortEntries(await window.api.listDir(path))
      setDirs((d) => ({ ...d, [path]: { entries } }))
      return entries
    } catch (e) {
      setDirs((d) => ({ ...d, [path]: { error: e instanceof Error ? e.message : String(e) } }))
      return []
    }
  }, [])

  // 最初の 2 段は自動で開いておく
  useEffect(() => {
    let alive = true
    const walk = async (path: string, depth: number): Promise<void> => {
      const list = await load(path)
      if (!alive || depth >= AUTO_DEPTH) return
      const sub = list.filter((e) => e.isDir).slice(0, AUTO_DIRS)
      setOpen((o) => new Set([...o, ...sub.map((s) => s.path)]))
      await Promise.all(sub.map((s) => walk(s.path, depth + 1)))
    }
    void walk(target.path, 1)
    return () => {
      alive = false
    }
  }, [target.path, load])

  // 画面からはみ出さないように置く (右に入らなければ左へ)
  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    const w = el.offsetWidth
    const h = el.offsetHeight
    const r = target.rect
    let left = r.right + 8
    if (left + w > window.innerWidth - 8) left = Math.max(8, r.left + 40 - w)
    if (left + w > window.innerWidth - 8) left = window.innerWidth - w - 8
    const top = Math.min(Math.max(8, r.top - 8), window.innerHeight - h - 8)
    setPos((p) => (p.left === left && p.top === top ? p : { left, top }))
  }, [target.rect, dirs])

  const toggle = (path: string): void => {
    setOpen((o) => {
      const n = new Set(o)
      if (n.has(path)) n.delete(path)
      else {
        n.add(path)
        if (!dirs[path]) void load(path)
      }
      return n
    })
  }

  const root = dirs[target.path]?.entries
  const nDirs = root?.filter((e) => e.isDir).length ?? 0
  const nFiles = root ? root.length - nDirs : 0
  const size = root?.filter((e) => !e.isDir).reduce((s, e) => s + e.size, 0) ?? 0

  /** guides: 上の段ごとに「まだ続くか」 */
  const renderDir = (path: string, guides: boolean[]): React.JSX.Element[] => {
    const st = dirs[path]
    const pad = guides.map((more, i) => (
      <span key={i} className={`peek-guide ${more ? 'pipe' : ''}`} />
    ))
    if (!st)
      return [
        <div key={path + ':load'} className="peek-node">
          {pad}
          <span className="peek-guide end" />
          <Loader2 size={12} className="spin" />
          <span className="peek-more">読み込み中…</span>
        </div>
      ]
    if (st.error)
      return [
        <div key={path + ':err'} className="peek-node">
          {pad}
          <span className="peek-guide end" />
          <span className="peek-more">開けません</span>
        </div>
      ]
    const list = st.entries ?? []
    if (!list.length)
      return [
        <div key={path + ':empty'} className="peek-node">
          {pad}
          <span className="peek-guide end" />
          <span className="peek-more">空のフォルダ</span>
        </div>
      ]
    const shown = list.slice(0, LIMIT)
    const rest = list.length - shown.length
    const out: React.JSX.Element[] = []
    shown.forEach((e, i) => {
      const last = i === shown.length - 1 && rest <= 0
      const isOpen = e.isDir && open.has(e.path)
      const sub = dirs[e.path]?.entries
      out.push(
        <div
          key={e.path}
          className={`peek-node ${e.isDir ? 'dir' : ''}`}
          title={e.isDir ? 'クリックで開く・閉じる／ダブルクリックでこのフォルダへ移動' : e.name}
          onClick={() => e.isDir && toggle(e.path)}
          onDoubleClick={() => e.isDir && onOpen(e.path)}
        >
          {pad}
          <span className={`peek-guide ${last ? 'end' : 'tee'}`} />
          {e.isDir ? (
            <>
              {isOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
              {isOpen ? (
                <FolderOpen size={14} className="peek-dir-icon" />
              ) : (
                <Folder size={14} className="peek-dir-icon" />
              )}
            </>
          ) : (
            <File size={13} className="peek-file-icon" />
          )}
          <span className="peek-name">{e.name}</span>
          <span className="peek-meta">
            {e.isDir ? (sub ? `${sub.length} 件` : '') : formatSize(e.size)}
          </span>
        </div>
      )
      if (isOpen) out.push(...renderDir(e.path, [...guides, !last]))
    })
    if (rest > 0)
      out.push(
        <div key={path + ':more'} className="peek-node">
          {pad}
          <span className="peek-guide end" />
          <span className="peek-more">…ほか {rest} 件</span>
        </div>
      )
    return out
  }

  return (
    <div
      ref={boxRef}
      className="peek"
      style={{ left: pos.left, top: pos.top }}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="peek-head">
        <span className="peek-badge">
          <FolderTree size={16} />
        </span>
        <div style={{ minWidth: 0 }}>
          <b>{target.name}</b>
          <small>
            {root
              ? `フォルダ ${nDirs}・ファイル ${nFiles}${nFiles ? `・${formatSize(size)}` : ''}`
              : '読み込み中…'}
          </small>
        </div>
      </div>
      <div className="peek-body">{renderDir(target.path, [])}</div>
      <div className="peek-foot">クリックで開閉・ダブルクリックでそのフォルダへ移動</div>
    </div>
  )
}

interface PeekHandlers {
  onMouseEnter: (e: React.MouseEvent<HTMLElement>) => void
  onMouseLeave: () => void
  onPointerDown: () => void
}

export function useFolderPeek(onOpen: (path: string) => void): {
  bind: (f: FsEntry) => PeekHandlers
  view: React.JSX.Element | null
  close: () => void
} {
  const [target, setTarget] = useState<Target | null>(null)
  const showTimer = useRef<number | null>(null)
  const hideTimer = useRef<number | null>(null)

  const clear = (): void => {
    if (showTimer.current) window.clearTimeout(showTimer.current)
    if (hideTimer.current) window.clearTimeout(hideTimer.current)
    showTimer.current = hideTimer.current = null
  }
  const close = useCallback((): void => {
    if (showTimer.current) window.clearTimeout(showTimer.current)
    if (hideTimer.current) window.clearTimeout(hideTimer.current)
    showTimer.current = hideTimer.current = null
    setTarget(null)
  }, [])
  const hideSoon = (): void => {
    if (showTimer.current) window.clearTimeout(showTimer.current)
    showTimer.current = null
    if (hideTimer.current) window.clearTimeout(hideTimer.current)
    hideTimer.current = window.setTimeout(() => setTarget(null), 250)
  }

  // キー操作・スクロール・ウィンドウから離れたら閉じる
  useEffect(() => {
    if (!target) return
    const onScroll = (e: Event): void => {
      if (!(e.target instanceof Element && e.target.closest('.peek'))) close()
    }
    window.addEventListener('keydown', close, true)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('keydown', close, true)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('blur', close)
    }
  }, [target, close])
  useEffect(() => clear, [])

  const bind = (f: FsEntry): PeekHandlers => ({
    onMouseEnter: (e) => {
      if (!f.isDir) return
      const el = e.currentTarget
      clear()
      if (target) {
        // すでに出ているときは、すぐに切り替える
        if (target.path !== f.path)
          setTarget({ path: f.path, name: f.name, rect: el.getBoundingClientRect() })
        return
      }
      showTimer.current = window.setTimeout(() => {
        if (!el.isConnected) return
        setTarget({ path: f.path, name: f.name, rect: el.getBoundingClientRect() })
      }, DELAY)
    },
    onMouseLeave: hideSoon,
    onPointerDown: close
  })

  const view = target ? (
    <Peek
      key={target.path}
      target={target}
      onOpen={(p) => {
        close()
        onOpen(p)
      }}
      onEnter={clear}
      onLeave={hideSoon}
    />
  ) : null
  return { bind, view, close }
}
