/** Office / Code 画面ごとのタブ・フォルダの履歴・選択状態 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { FsEntry } from '../../../shared/types'
import { store } from './store'

interface Tab {
  id: string
  /** 開いたフォルダの履歴 (戻る / 進む) */
  history: string[]
  index: number
}

export interface TabInfo {
  id: string
  dir: string
}

export interface BrowserState {
  currentDir: string
  /** フォルダを開く (履歴に積む) */
  setCurrentDir: (d: string) => void
  back: () => void
  forward: () => void
  canBack: boolean
  canForward: boolean
  tabs: TabInfo[]
  activeTab: string
  newTab: (dir?: string) => void
  closeTab: (id: string) => void
  switchTab: (id: string) => void
  /** プレビューに表示しているファイル */
  selected: FsEntry | null
  setSelected: (e: FsEntry | null) => void
  refreshKey: number
  refresh: () => void
}

const newId = (): string => Math.random().toString(36).slice(2, 9)
const norm = (p: string): string => p.replace(/[\\/]+$/, '').toLowerCase()
const inside = (p: string, root: string): boolean =>
  norm(p) === norm(root) || norm(p).startsWith(norm(root) + (root.includes('\\') ? '\\' : '/'))

function restoreTabs(key: string, root: string | null): { tabs: Tab[]; active: string } {
  const first: Tab = { id: newId(), history: [root ?? ''], index: 0 }
  if (!root) return { tabs: [first], active: first.id }
  try {
    const v = JSON.parse(store.get(key) ?? '') as { dirs: string[]; active: number }
    const dirs = v.dirs.filter((d) => typeof d === 'string' && inside(d, root))
    if (dirs.length) {
      const tabs = dirs.map((d) => ({ id: newId(), history: [d], index: 0 }))
      return { tabs, active: tabs[Math.min(Math.max(0, v.active), tabs.length - 1)].id }
    }
  } catch {
    /* noop */
  }
  return { tabs: [first], active: first.id }
}

export function useBrowserState(page: string, rootDir: string | null): BrowserState {
  const key = `tabs.${page}`
  const [state, setState] = useState(() => restoreTabs(key, rootDir))
  const [selected, setSelected] = useState<FsEntry | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)

  // ルートが変わったらタブを 1 つに戻す (最初の表示では保存したタブを使う)
  const [lastRoot, setLastRoot] = useState(rootDir)
  if (lastRoot !== rootDir) {
    setLastRoot(rootDir)
    const t: Tab = { id: newId(), history: [rootDir ?? ''], index: 0 }
    setState({ tabs: [t], active: t.id })
    setSelected(null)
  }

  const active = state.tabs.find((t) => t.id === state.active) ?? state.tabs[0]
  const currentDir = active.history[active.index] ?? ''

  useEffect(() => {
    store.set(
      key,
      JSON.stringify({
        dirs: state.tabs.map((t) => t.history[t.index]),
        active: state.tabs.findIndex((t) => t.id === state.active)
      })
    )
  }, [state, key])

  const updateActive = useCallback((fn: (t: Tab) => Tab) => {
    setState((s) => ({ ...s, tabs: s.tabs.map((t) => (t.id === s.active ? fn(t) : t)) }))
  }, [])

  const setCurrentDir = useCallback(
    (d: string) => {
      updateActive((t) => {
        if (t.history[t.index] === d) return t
        const history = [...t.history.slice(0, t.index + 1), d].slice(-100)
        return { ...t, history, index: history.length - 1 }
      })
      setSelected(null)
    },
    [updateActive]
  )
  const back = useCallback(() => {
    updateActive((t) => ({ ...t, index: Math.max(0, t.index - 1) }))
    setSelected(null)
  }, [updateActive])
  const forward = useCallback(() => {
    updateActive((t) => ({ ...t, index: Math.min(t.history.length - 1, t.index + 1) }))
    setSelected(null)
  }, [updateActive])

  const newTab = useCallback(
    (dir?: string) => {
      const t: Tab = { id: newId(), history: [dir ?? rootDir ?? ''], index: 0 }
      setState((s) => {
        const i = s.tabs.findIndex((x) => x.id === s.active)
        const tabs = [...s.tabs]
        tabs.splice(i + 1, 0, t)
        return { tabs, active: t.id }
      })
      setSelected(null)
    },
    [rootDir]
  )
  const closeTab = useCallback((id: string) => {
    setState((s) => {
      if (s.tabs.length <= 1) return s
      const i = s.tabs.findIndex((t) => t.id === id)
      const tabs = s.tabs.filter((t) => t.id !== id)
      const active = s.active === id ? tabs[Math.min(i, tabs.length - 1)].id : s.active
      return { tabs, active }
    })
    setSelected(null)
  }, [])
  const switchTab = useCallback((id: string) => {
    setState((s) => (s.tabs.some((t) => t.id === id) ? { ...s, active: id } : s))
    setSelected(null)
  }, [])

  const refresh = useCallback(() => setRefreshKey((k) => k + 1), [])
  const tabs = useMemo(
    () => state.tabs.map((t) => ({ id: t.id, dir: t.history[t.index] ?? '' })),
    [state.tabs]
  )

  return {
    currentDir,
    setCurrentDir,
    back,
    forward,
    canBack: active.index > 0,
    canForward: active.index < active.history.length - 1,
    tabs,
    activeTab: state.active,
    newTab,
    closeTab,
    switchTab,
    selected,
    setSelected,
    refreshKey,
    refresh
  }
}
