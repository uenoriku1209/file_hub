/** 最近使ったフォルダ・ファイルと、★ (お気に入り) のフォルダ。Office / Code で共通 */
import { useSyncExternalStore } from 'react'
import { store } from './store'

export interface RecentItem {
  path: string
  /** 最後に開いた時刻 (ミリ秒) */
  at: number
  /** どちらの画面で開いたか */
  page: 'office' | 'code'
}

export interface PlacesState {
  recentDirs: RecentItem[]
  recentFiles: RecentItem[]
  favorites: string[]
}

const KEY = 'places'
const MAX_RECENT = 30
const same = (a: string, b: string): boolean =>
  a.replace(/[\\/]+$/, '').toLowerCase() === b.replace(/[\\/]+$/, '').toLowerCase()

function load(): PlacesState {
  try {
    const v = JSON.parse(store.get(KEY) ?? '') as Partial<PlacesState>
    return {
      recentDirs: Array.isArray(v.recentDirs) ? v.recentDirs : [],
      recentFiles: Array.isArray(v.recentFiles) ? v.recentFiles : [],
      favorites: Array.isArray(v.favorites) ? v.favorites.filter((x) => typeof x === 'string') : []
    }
  } catch {
    return { recentDirs: [], recentFiles: [], favorites: [] }
  }
}

let state = load()
const listeners = new Set<() => void>()
function set(next: PlacesState): void {
  state = next
  store.set(KEY, JSON.stringify(next))
  listeners.forEach((l) => l())
}

export function usePlaces(): PlacesState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state
  )
}

const push = (list: RecentItem[], item: RecentItem): RecentItem[] =>
  [item, ...list.filter((x) => !same(x.path, item.path))].slice(0, MAX_RECENT)

export function addRecentDir(path: string, page: 'office' | 'code'): void {
  if (!path || (state.recentDirs[0] && same(state.recentDirs[0].path, path))) return
  set({ ...state, recentDirs: push(state.recentDirs, { path, at: Date.now(), page }) })
}

export function addRecentFile(path: string, page: 'office' | 'code'): void {
  if (!path || (state.recentFiles[0] && same(state.recentFiles[0].path, path))) return
  set({ ...state, recentFiles: push(state.recentFiles, { path, at: Date.now(), page }) })
}

export function removeRecent(kind: 'dir' | 'file', path: string): void {
  if (kind === 'dir')
    set({ ...state, recentDirs: state.recentDirs.filter((x) => !same(x.path, path)) })
  else set({ ...state, recentFiles: state.recentFiles.filter((x) => !same(x.path, path)) })
}

export function isFavorite(path: string, s: PlacesState = state): boolean {
  return s.favorites.some((f) => same(f, path))
}

export function toggleFavorite(path: string): boolean {
  const on = !isFavorite(path)
  set({
    ...state,
    favorites: on ? [...state.favorites, path] : state.favorites.filter((f) => !same(f, path))
  })
  return on
}

/** ★ の並び替え (from 番目を to 番目へ) */
export function moveFavorite(from: number, to: number): void {
  const list = [...state.favorites]
  const [x] = list.splice(from, 1)
  if (x === undefined) return
  list.splice(Math.max(0, Math.min(list.length, to)), 0, x)
  set({ ...state, favorites: list })
}
