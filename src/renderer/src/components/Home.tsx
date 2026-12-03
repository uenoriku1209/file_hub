/**
 * ホーム画面 (新しいタブで開く)。
 * 上から: 検索 → 最近使ったもの → ★ お気に入り → よく使う場所・ドライブ
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Search,
  Sparkles,
  Folder,
  FolderOpen,
  File,
  Star,
  X,
  Clock,
  HardDrive,
  Monitor,
  FileText,
  Download,
  Image,
  Music,
  Video,
  Home as HomeIcon,
  Loader2,
  CornerDownLeft
} from 'lucide-react'
import type { FsEntry, Place } from '../../../shared/types'
import type { AiSearchHit } from '../../../shared/ai'
import type { BrowserState } from '../lib/browserState'
import { basename, errorMessage, formatSize, parentDir } from '../lib/format'
import { isFavorite, removeRecent, toggleFavorite, usePlaces, type RecentItem } from '../lib/places'
import { useToast } from '../lib/toast'

interface Props {
  page: 'office' | 'code'
  state: BrowserState
  active: boolean
}

const PLACE_ICON: Record<string, typeof Folder> = {
  desktop: Monitor,
  documents: FileText,
  downloads: Download,
  pictures: Image,
  music: Music,
  videos: Video,
  home: HomeIcon
}

/** 「3 分前」「昨日 14:20」のような表示 */
function ago(t: number): string {
  const d = Date.now() - t
  if (d < 60_000) return 'たった今'
  if (d < 3600_000) return `${Math.floor(d / 60_000)} 分前`
  const date = new Date(t)
  const hm = `${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`
  const today = new Date()
  const yest = new Date(today.getTime() - 86400_000)
  if (date.toDateString() === today.toDateString()) return `今日 ${hm}`
  if (date.toDateString() === yest.toDateString()) return `昨日 ${hm}`
  return `${date.getMonth() + 1}/${date.getDate()}`
}

const looksLikePath = (s: string): boolean => /^([a-zA-Z]:[\\/]|\\\\|\/|~[\\/]?)/.test(s.trim())

type Hit = { kind: 'dir' | 'file'; path: string; name: string; sub?: string }

export function Home({ page, state, active }: Props): React.JSX.Element {
  const toast = useToast()
  const places = usePlaces()
  const [sysPlaces, setSysPlaces] = useState<Place[]>([])
  const [missing, setMissing] = useState<Set<string>>(new Set())
  const [query, setQuery] = useState('')
  const [mode, setMode] = useState<'name' | 'ai'>('name')
  const [hits, setHits] = useState<Hit[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  /** 名前検索のために読んだフォルダの中身 (ホームを開いている間は使い回す) */
  const scanCache = useRef(new Map<string, FsEntry[]>())

  useEffect(() => {
    window.api
      .places()
      .then(setSysPlaces)
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (active) inputRef.current?.focus()
  }, [active])

  // 消えたフォルダ・ファイルは出さない
  const recentDirs = places.recentDirs
  const recentFiles = places.recentFiles
  useEffect(() => {
    const all = [...recentDirs.slice(0, 12), ...recentFiles.slice(0, 16)].map((r) => r.path)
    let alive = true
    Promise.all(all.map((p) => window.api.exists(p).catch(() => false))).then((ok) => {
      if (alive) setMissing(new Set(all.filter((_, i) => !ok[i])))
    })
    return () => {
      alive = false
    }
  }, [recentDirs, recentFiles])

  const shownDirs = recentDirs.filter((r) => !missing.has(r.path)).slice(0, 6)
  const shownFiles = recentFiles.filter((r) => !missing.has(r.path)).slice(0, 8)

  const openFile = async (path: string): Promise<void> => {
    const dir = parentDir(path)
    state.openFolder(dir)
    try {
      const f = (await window.api.listDir(dir)).find((x) => x.path === path)
      if (f) state.setSelected(f)
    } catch (e) {
      toast('error', errorMessage(e))
    }
  }
  const openHit = (h: Hit): void => {
    if (h.kind === 'dir') state.openFolder(h.path)
    else openFile(h.path)
  }

  /** 名前で探す範囲: ★ と最近使ったフォルダ (中に含まれるものは除く) */
  const scope = useMemo(() => {
    const list = [...places.favorites, ...recentDirs.slice(0, 8).map((r) => r.path)]
    const low = (p: string): string => p.replace(/[\\/]+$/, '').toLowerCase()
    const uniq = [...new Set(list.map(low))].map((l) => list.find((p) => low(p) === l)!)
    return uniq.filter(
      (p) =>
        !uniq.some((q) => q !== p && low(p).startsWith(low(q) + (q.includes('\\') ? '\\' : '/')))
    )
  }, [places.favorites, recentDirs])

  // 名前の検索 (入力が止まってから)
  useEffect(() => {
    if (mode !== 'name') return
    const q = query.trim().toLowerCase()
    if (!q || looksLikePath(q)) {
      setHits(null)
      return
    }
    let alive = true
    const timer = window.setTimeout(async () => {
      setBusy(true)
      const out: Hit[] = []
      for (const base of scope) {
        let entries = scanCache.current.get(base)
        if (!entries) {
          entries = await window.api
            .scanDir(base)
            .then((r) => r.entries)
            .catch(() => [] as FsEntry[])
          scanCache.current.set(base, entries)
        }
        if (!alive) return
        const sep = base.includes('\\') ? '\\' : '/'
        const dirs = new Set<string>()
        for (const e of entries) {
          if (e.rel) {
            const parts = e.rel.split(/[\\/]/)
            for (let i = 1; i <= parts.length; i++) dirs.add(parts.slice(0, i).join(sep))
          }
          if (e.name.toLowerCase().includes(q))
            out.push({ kind: 'file', path: e.path, name: e.name, sub: parentDir(e.path) })
        }
        for (const rel of dirs) {
          const name = rel.split(sep).pop() ?? rel
          if (name.toLowerCase().includes(q)) {
            const path = base.replace(/[\\/]+$/, '') + sep + rel
            out.push({ kind: 'dir', path, name, sub: parentDir(path) })
          }
        }
        if (out.length > 200) break
      }
      if (!alive) return
      out.sort((a, b) =>
        a.kind === b.kind ? a.name.length - b.name.length : a.kind === 'dir' ? -1 : 1
      )
      setHits(out.slice(0, 60))
      setBusy(false)
    }, 220)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [query, mode, scope])

  const runAi = async (): Promise<void> => {
    const q = query.trim()
    if (!q) return
    setBusy(true)
    setError('')
    try {
      const r: AiSearchHit[] = await window.api.ai.searchAll(q)
      setHits(
        r.map((h) => ({
          kind: h.kind,
          path: h.path,
          name: h.name,
          sub: h.kind === 'dir' ? h.snippet : h.snippet || parentDir(h.path)
        }))
      )
    } catch (e) {
      setError(errorMessage(e))
      setHits(null)
    } finally {
      setBusy(false)
    }
  }

  const submit = async (): Promise<void> => {
    const q = query.trim().replace(/^"|"$/g, '')
    if (!q) return
    if (looksLikePath(q)) {
      try {
        if (!(await window.api.exists(q))) throw new Error('見つかりません')
        const isDir = await window.api
          .listDir(q)
          .then(() => true)
          .catch(() => false)
        if (isDir) state.openFolder(q)
        else openFile(q)
      } catch (e) {
        toast('error', `開けません: ${errorMessage(e)}`)
      }
      return
    }
    if (mode === 'ai') runAi()
    else if (hits?.[0]) openHit(hits[0])
  }

  const pickFolder = async (): Promise<void> => {
    try {
      const d = await window.api.selectFolder()
      if (d) state.openFolder(d)
    } catch (e) {
      toast('error', errorMessage(e))
    }
  }

  const star = (path: string, on: boolean): React.JSX.Element => (
    <button
      className={`icon-toggle ${on ? 'on' : ''}`}
      title={on ? '★ から外す' : '★ に追加'}
      onClick={(e) => {
        e.stopPropagation()
        toggleFavorite(path)
      }}
    >
      <Star size={14} fill={on ? 'currentColor' : 'none'} />
    </button>
  )

  const folders = sysPlaces.filter((p) => p.kind === 'folder')
  const drives = sysPlaces.filter((p) => p.kind === 'drive')

  return (
    <div className="home">
      <div className="home-inner">
        {/* 検索 */}
        <div className="home-search">
          {mode === 'ai' ? <Sparkles size={17} /> : <Search size={17} />}
          <input
            ref={inputRef}
            value={query}
            placeholder={
              mode === 'ai'
                ? '内容で探す（例: 去年の見積書、実験のグラフ）'
                : 'ファイル・フォルダ名で探す／パスを入力して開く'
            }
            onChange={(e) => {
              setQuery(e.target.value)
              setError('')
              if (mode === 'ai') setHits(null)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) submit()
              if (e.key === 'Escape') setQuery('')
            }}
          />
          {busy && <Loader2 size={15} className="spin" />}
          {query && looksLikePath(query) && (
            <span className="home-hint">
              <CornerDownLeft size={12} /> で開く
            </span>
          )}
          <div className="seg small">
            <button className={mode === 'name' ? 'on' : ''} onClick={() => setMode('name')}>
              名前
            </button>
            <button
              className={mode === 'ai' ? 'on' : ''}
              onClick={() => {
                setMode('ai')
                setHits(null)
              }}
              title="ローカル AI の索引から、内容の近いファイル・フォルダを探します"
            >
              <Sparkles size={12} /> AI
            </button>
          </div>
        </div>
        {mode === 'name' && query.trim() && !looksLikePath(query) && (
          <div className="muted small home-scope">
            ★ と最近使ったフォルダ（{scope.length} か所）の中を探しています
          </div>
        )}
        {error && <div className="callout danger">{error}</div>}
        {hits && (
          <div className="home-results card">
            {hits.length === 0 && <div className="empty">見つかりませんでした</div>}
            {hits.map((h) => (
              <button key={h.kind + h.path} className="home-row" onClick={() => openHit(h)}>
                {h.kind === 'dir' ? <Folder size={15} /> : <File size={15} />}
                <span className="home-row-name">{h.name}</span>
                <span className="home-row-sub">{h.sub}</span>
              </button>
            ))}
          </div>
        )}

        {!hits && (
          <>
            {/* 最近使ったもの */}
            <section className="home-section">
              <h3>
                <Clock size={14} /> 最近使ったフォルダ
              </h3>
              {shownDirs.length === 0 ? (
                <p className="muted small">フォルダを開くと、ここに最大 6 件まで表示されます</p>
              ) : (
                <div className="home-grid">
                  {shownDirs.map((r) => (
                    <RecentCard
                      key={r.path}
                      item={r}
                      onOpen={() => state.openFolder(r.path)}
                      star={star(r.path, isFavorite(r.path, places))}
                      onRemove={() => removeRecent('dir', r.path)}
                    />
                  ))}
                </div>
              )}
            </section>

            {shownFiles.length > 0 && (
              <section className="home-section">
                <h3>
                  <File size={14} /> 最近使ったファイル
                </h3>
                <div className="home-list card">
                  {shownFiles.map((r) => (
                    <div
                      key={r.path}
                      className="home-row"
                      role="button"
                      tabIndex={0}
                      onClick={() => openFile(r.path)}
                      onKeyDown={(e) => e.key === 'Enter' && openFile(r.path)}
                    >
                      <File size={15} />
                      <span className="home-row-name">{basename(r.path)}</span>
                      <span className="home-row-sub">{parentDir(r.path)}</span>
                      <span className={`badge ${r.page === page ? '' : 'soft'}`}>
                        {r.page === 'office' ? 'Office' : 'Code'}
                      </span>
                      <span className="home-time">{ago(r.at)}</span>
                      <button
                        className="icon-toggle"
                        title="履歴から削除"
                        onClick={(e) => {
                          e.stopPropagation()
                          removeRecent('file', r.path)
                        }}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* ★ お気に入り */}
            <section className="home-section">
              <h3>
                <Star size={14} /> お気に入り
              </h3>
              {places.favorites.length === 0 ? (
                <p className="muted small">
                  フォルダの ☆ を押すと追加されます（左のフォルダ欄の上にも並びます）
                </p>
              ) : (
                <div className="home-chips">
                  {places.favorites.map((f) => (
                    <div
                      key={f}
                      className="home-chip"
                      role="button"
                      tabIndex={0}
                      title={f}
                      onClick={() => state.openFolder(f)}
                      onKeyDown={(e) => e.key === 'Enter' && state.openFolder(f)}
                    >
                      <FolderOpen size={14} />
                      <span>{basename(f) || f}</span>
                      {star(f, true)}
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* よく使う場所・ドライブ */}
            <section className="home-section">
              <h3>
                <HardDrive size={14} /> 場所
              </h3>
              <div className="home-places">
                {folders.map((p) => {
                  const Icon = PLACE_ICON[p.id ?? ''] ?? Folder
                  return (
                    <button
                      key={p.path}
                      className="place-btn"
                      title={p.path}
                      onClick={() => state.openFolder(p.path)}
                    >
                      <Icon size={14} /> {p.name}
                    </button>
                  )
                })}
                <span className="place-sep" />
                {drives.map((d) => (
                  <button
                    key={d.path}
                    className="place-btn drive"
                    title={d.path}
                    onClick={() => state.openFolder(d.path)}
                  >
                    <HardDrive size={14} />
                    <span>{d.name}</span>
                    {d.total ? (
                      <span
                        className="drive-meter"
                        title={`空き ${formatSize(d.free ?? 0)} / ${formatSize(d.total)}`}
                      >
                        <span style={{ width: `${(1 - (d.free ?? 0) / d.total) * 100}%` }} />
                      </span>
                    ) : null}
                    {d.free !== undefined && (
                      <span className="muted">{formatSize(d.free)} 空き</span>
                    )}
                  </button>
                ))}
                <button className="place-btn ghost" onClick={pickFolder}>
                  <FolderOpen size={14} /> 別のフォルダを選ぶ…
                </button>
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  )
}

function RecentCard({
  item,
  onOpen,
  star,
  onRemove
}: {
  item: RecentItem
  onOpen: () => void
  star: React.ReactNode
  onRemove: () => void
}): React.JSX.Element {
  return (
    <div
      className="recent-card"
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => e.key === 'Enter' && onOpen()}
      title={item.path}
    >
      <div className="recent-head">
        <Folder size={16} />
        <strong>{basename(item.path) || item.path}</strong>
        <span className="recent-actions">
          {star}
          <button
            className="icon-toggle"
            title="履歴から削除"
            onClick={(e) => {
              e.stopPropagation()
              onRemove()
            }}
          >
            <X size={13} />
          </button>
        </span>
      </div>
      <div className="recent-path">{parentDir(item.path)}</div>
      <div className="recent-time">{ago(item.at)}</div>
    </div>
  )
}
