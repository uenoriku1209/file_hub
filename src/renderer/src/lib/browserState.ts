/**
 * Office / Code 画面ごとのタブ・フォルダの履歴・選択状態。
 * タブごとに「起点のフォルダ (左のフォルダ一覧の一番上)」を持つ。
 * dir が空のときはホーム画面
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { FsEntry } from '../../../shared/types'
import { store } from './store'
import { addRecentDir, addRecentFile } from './places'

interface Loc {
  /** 左のフォルダ一覧の起点 */
  root: string
  /** 開いているフォルダ ('' ならホーム) */
  dir: string
}

interface Tab {
  id: string
  /** 開いた場所の履歴 (戻る / 進む) */
  history: Loc[]
  index: number
}

export interface TabInfo {
  id: string
  /** '' ならホーム */
  dir: string
}

export interface BrowserState {
  /** 開いているフォルダ ('' ならホーム) */
  currentDir: string
  /** 左のフォルダ一覧の起点 ('' ならホーム) */
  rootDir: string
  isHome: boolean
  /** フォルダを開く (起点の外なら、そのフォルダを新しい起点にする) */
  setCurrentDir: (d: string) => void
  /** フォルダを起点として開く (ホーム・お気に入りなどから) */
  openFolder: (d: string) => void
  /** このタブでホームを開く */
  goHome: () => void
  back: () => void
  forward: () => void
  canBack: boolean
  canForward: boolean
  tabs: TabInfo[]
  activeTab: string
  /** 新しいタブ (dir を省くとホーム) */
  newTab: (dir?: string) => void
  /** 今のタブを複製 */
  duplicateTab: () => void
  closeTab: (id: string) => void
  switchTab: (id: string) => void
  /** プレビューに表示しているファイル */
  selected: FsEntry | null
  setSelected: (e: FsEntry | null) => void
  refreshKey: number
  refresh: () => void
}

const HOME: Loc = { root: '', dir: '' }
const newId = (): string => Math.random().toString(36).slice(2, 9)
const norm = (p: string): string => p.replace(/[\\/]+$/, '').toLowerCase()
export const insideDir = (p: string, root: string): boolean =>
  !!root &&
  (norm(p) === norm(root) || norm(p).startsWith(norm(root) + (root.includes('\\') ? '\\' : '/')))

function restoreTabs(key: string): { tabs: Tab[]; active: string } {
  const home: Tab = { id: newId(), history: [HOME], index: 0 }
  try {
    const v = JSON.parse(store.get(key) ?? '') as {
      v?: number
      tabs?: Loc[]
      dirs?: string[]
      active: number
    }
    let locs: Loc[] = []
    if (v.v === 2 && Array.isArray(v.tabs))
      locs = v.tabs.filter((l) => typeof l?.dir === 'string' && typeof l?.root === 'string')
    else if (Array.isArray(v.dirs)) {
      // 以前の保存形式 (フォルダは 1 つの起点だけ)
      const root = store.get('rootDir') ?? ''
      locs = v.dirs
        .filter((d) => typeof d === 'string' && d)
        .map((d) => ({ root: root && insideDir(d, root) ? root : d, dir: d }))
    }
    if (locs.length) {
      const tabs = locs.map((l) => ({ id: newId(), history: [l], index: 0 }))
      return { tabs, active: tabs[Math.min(Math.max(0, v.active), tabs.length - 1)].id }
    }
  } catch {
    /* noop */
  }
  return { tabs: [home], active: home.id }
}

export function useBrowserState(page: 'office' | 'code'): BrowserState {
  const key = `tabs.${page}`
  const [state, setState] = useState(() => restoreTabs(key))
  const [selected, setSelectedState] = useState<FsEntry | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)

  const active = state.tabs.find((t) => t.id === state.active) ?? state.tabs[0]
  const loc = active.history[active.index] ?? HOME
  const currentDir = loc.dir

  useEffect(() => {
    store.set(
      key,
      JSON.stringify({
        v: 2,
        tabs: state.tabs.map((t) => t.history[t.index] ?? HOME),
        active: state.tabs.findIndex((t) => t.id === state.active)
      })
    )
  }, [state, key])

  // 開いたフォルダを「最近使ったフォルダ」に記録
  useEffect(() => {
    if (currentDir) addRecentDir(currentDir, page)
  }, [currentDir, page])

  const updateActive = useCallback((fn: (t: Tab) => Tab) => {
    setState((s) => ({ ...s, tabs: s.tabs.map((t) => (t.id === s.active ? fn(t) : t)) }))
  }, [])

  const pushLoc = useCallback(
    (make: (cur: Loc) => Loc) => {
      updateActive((t) => {
        const cur = t.history[t.index] ?? HOME
        const next = make(cur)
        if (next.dir === cur.dir && next.root === cur.root) return t
        const history = [...t.history.slice(0, t.index + 1), next].slice(-100)
        return { ...t, history, index: history.length - 1 }
      })
      setSelectedState(null)
    },
    [updateActive]
  )

  const setCurrentDir = useCallback(
    (d: string) =>
      pushLoc((cur) =>
        d && insideDir(d, cur.root) ? { root: cur.root, dir: d } : { root: d, dir: d }
      ),
    [pushLoc]
  )
  const openFolder = useCallback((d: string) => pushLoc(() => ({ root: d, dir: d })), [pushLoc])
  const goHome = useCallback(() => pushLoc(() => HOME), [pushLoc])

  const back = useCallback(() => {
    updateActive((t) => ({ ...t, index: Math.max(0, t.index - 1) }))
    setSelectedState(null)
  }, [updateActive])
  const forward = useCallback(() => {
    updateActive((t) => ({ ...t, index: Math.min(t.history.length - 1, t.index + 1) }))
    setSelectedState(null)
  }, [updateActive])

  const insertTab = useCallback((t: Tab) => {
    setState((s) => {
      const i = s.tabs.findIndex((x) => x.id === s.active)
      const tabs = [...s.tabs]
      tabs.splice(i + 1, 0, t)
      return { tabs, active: t.id }
    })
    setSelectedState(null)
  }, [])

  const newTab = useCallback(
    (dir?: string) => {
      const l: Loc = dir ? { root: insideDir(dir, loc.root) ? loc.root : dir, dir } : HOME
      insertTab({ id: newId(), history: [l], index: 0 })
    },
    [insertTab, loc.root]
  )
  const duplicateTab = useCallback(() => {
    insertTab({
      id: newId(),
      history: active.history.slice(0, active.index + 1),
      index: active.index
    })
  }, [insertTab, active])

  const closeTab = useCallback((id: string) => {
    setState((s) => {
      // 最後のタブを閉じたらホームに戻す
      if (s.tabs.length <= 1) {
        const t: Tab = { id: newId(), history: [HOME], index: 0 }
        return { tabs: [t], active: t.id }
      }
      const i = s.tabs.findIndex((t) => t.id === id)
      const tabs = s.tabs.filter((t) => t.id !== id)
      const active = s.active === id ? tabs[Math.min(i, tabs.length - 1)].id : s.active
      return { tabs, active }
    })
    setSelectedState(null)
  }, [])
  const switchTab = useCallback((id: string) => {
    setState((s) => (s.tabs.some((t) => t.id === id) ? { ...s, active: id } : s))
    setSelectedState(null)
  }, [])

  const setSelected = useCallback(
    (e: FsEntry | null) => {
      setSelectedState(e)
      if (e && !e.isDir) addRecentFile(e.path, page)
    },
    [page]
  )

  const refresh = useCallback(() => setRefreshKey((k) => k + 1), [])
  const tabs = useMemo(
    () => state.tabs.map((t) => ({ id: t.id, dir: (t.history[t.index] ?? HOME).dir })),
    [state.tabs]
  )

  return {
    currentDir,
    rootDir: loc.root,
    isHome: !currentDir,
    setCurrentDir,
    openFolder,
    goHome,
    back,
    forward,
    canBack: active.index > 0,
    canForward: active.index < active.history.length - 1,
    tabs,
    activeTab: state.active,
    newTab,
    duplicateTab,
    closeTab,
    switchTab,
    selected,
    setSelected,
    refreshKey,
    refresh
  }
}
