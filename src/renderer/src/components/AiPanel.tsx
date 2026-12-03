/** ローカル AI: 言葉に関係するファイルの検索・要約・整理の提案 */
import { useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  Sparkles,
  Search,
  FileText,
  FolderTree,
  X,
  Loader2,
  Database,
  Square,
  ShieldCheck,
  Check,
  Folder
} from 'lucide-react'
import type { FsEntry } from '../../../shared/types'
import type {
  AiIndexStatus,
  AiOrganizeGranularity,
  AiOrganizeGroup,
  AiOrganizeMethod,
  AiSearchHit
} from '../../../shared/ai'
import { basename, errorMessage, formatDate } from '../lib/format'
import { useToast } from '../lib/toast'

type Tab = 'search' | 'summary' | 'organize'

interface Props {
  rootDir: string
  currentDir: string
  selection: FsEntry[]
  onClose: () => void
  onOpenFile: (path: string) => void
  onOpenDir: (path: string) => void
  onChanged: () => void
}

const newJob = (): string => Math.random().toString(36).slice(2)

export function AiPanel(p: Props): React.JSX.Element {
  const toast = useToast()
  const [tabPick, setTab] = useState<Tab>(p.selection.length ? 'summary' : 'search')
  /** 要約用のモデルがあるか (なければ要約タブを出さない) */
  const [hasChat, setHasChat] = useState(false)
  const tab: Tab = tabPick === 'summary' && !hasChat ? 'search' : tabPick
  const [status, setStatus] = useState<AiIndexStatus | null>(null)
  const [indexing, setIndexing] = useState<{
    job: string
    done: number
    total: number
    current?: string
  } | null>(null)
  const [error, setError] = useState('')
  const [local, setLocal] = useState(true)

  useEffect(() => {
    window.api.ai
      .status(p.rootDir)
      .then(setStatus)
      .catch(() => {})
    window.api.ai
      .loadSettings()
      .then((s) => {
        setLocal(/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(s.endpoint))
        setHasChat(!!s.chatModel.trim())
      })
      .catch(() => {})
  }, [p.rootDir])

  useEffect(
    () =>
      window.api.ai.onProgress((pr) => {
        setIndexing((cur) => (cur && cur.job === pr.job ? { ...cur, ...pr } : cur))
      }),
    []
  )

  const { onClose } = p
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const buildIndex = async (): Promise<void> => {
    const job = newJob()
    setError('')
    setIndexing({ job, done: 0, total: 0 })
    try {
      setStatus(await window.api.ai.index(p.rootDir, job))
      toast('success', '索引を更新しました')
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setIndexing(null)
    }
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && p.onClose()}
    >
      <div className="modal ai-modal">
        <div className="modal-head">
          <div className="modal-title">
            <Sparkles size={16} /> AI アシスタント
            <span className={`badge ${local ? 'ok' : 'danger'}`} title="AI の接続先">
              <ShieldCheck size={12} /> {local ? 'このパソコン内で処理' : '外部サーバーに送信'}
            </span>
          </div>
          <button className="btn-icon small ghost" onClick={p.onClose} title="閉じる (Esc)">
            <X size={15} />
          </button>
        </div>

        <div className="ai-index">
          <Database size={14} />
          {indexing ? (
            <>
              <span className="ai-index-text">
                索引を作成中… {indexing.done}/{indexing.total || '?'}
                {indexing.current && <span className="muted"> {indexing.current}</span>}
              </span>
              <div className="progress">
                <span
                  style={{
                    width: `${indexing.total ? (indexing.done / indexing.total) * 100 : 5}%`
                  }}
                />
              </div>
              <button className="btn small" onClick={() => window.api.ai.cancel(indexing.job)}>
                <Square size={12} /> 止める
              </button>
            </>
          ) : (
            <>
              <span className="ai-index-text">
                {status && status.files > 0
                  ? `${status.files.toLocaleString()} ファイルの索引（${status.model}${
                      status.updatedAt ? ` ・ ${formatDate(status.updatedAt)}` : ''
                    }）`
                  : '索引はまだありません（検索に必要です）'}
              </span>
              <button className="btn small" onClick={buildIndex}>
                {status && status.files > 0 ? '索引を更新' : '索引を作成'}
              </button>
            </>
          )}
        </div>
        {error && <div className="callout danger">{error}</div>}

        <div className="seg ai-tabs">
          <button className={tab === 'search' ? 'on' : ''} onClick={() => setTab('search')}>
            <Search size={13} /> 関連ファイルを探す
          </button>
          {hasChat && (
            <button className={tab === 'summary' ? 'on' : ''} onClick={() => setTab('summary')}>
              <FileText size={13} /> 要約
            </button>
          )}
          <button className={tab === 'organize' ? 'on' : ''} onClick={() => setTab('organize')}>
            <FolderTree size={13} /> 整理の提案
          </button>
        </div>

        <div className="ai-body">
          {tab === 'search' && (
            <SearchTab rootDir={p.rootDir} onOpenFile={p.onOpenFile} onOpenDir={p.onOpenDir} />
          )}
          {tab === 'summary' && <SummaryTab selection={p.selection} />}
          {tab === 'organize' && (
            <OrganizeTab
              dir={p.currentDir}
              rootDir={p.rootDir}
              hasChat={hasChat}
              onChanged={p.onChanged}
            />
          )}
        </div>
      </div>
    </div>
  )
}

function SearchTab({
  rootDir,
  onOpenFile,
  onOpenDir
}: {
  rootDir: string
  onOpenFile: (path: string) => void
  onOpenDir: (path: string) => void
}): React.JSX.Element {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<AiSearchHit[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async (): Promise<void> => {
    if (!q.trim()) return
    setBusy(true)
    setError('')
    try {
      setHits(await window.api.ai.search(rootDir, q.trim()))
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  const rel = (path: string): string => path.slice(rootDir.length).replace(/^[\\/]/, '')
  return (
    <>
      <div className="ai-search">
        <Search size={15} />
        <input
          autoFocus
          value={q}
          placeholder="例: 予算の見積もり、実験結果のグラフ、契約書"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && run()}
        />
        <button className="btn small btn-primary" onClick={run} disabled={busy || !q.trim()}>
          {busy ? <Loader2 size={13} className="spin" /> : '検索'}
        </button>
      </div>
      {error && <div className="callout danger">{error}</div>}
      {hits && hits.length === 0 && <div className="empty">見つかりませんでした</div>}
      {hits?.some((h) => h.kind === 'dir') && <div className="ai-hits-label">フォルダ</div>}
      <div className="ai-hits">
        {hits
          ?.filter((h) => h.kind === 'dir')
          .map((h) => (
            <button key={h.path} className="ai-hit dir" onClick={() => onOpenDir(h.path)}>
              <div className="ai-hit-head">
                <Folder size={14} />
                <strong>{h.name}</strong>
                {!!h.count && <span className="muted small">関係するファイル {h.count} 件</span>}
                <span className="ai-score">
                  <span style={{ width: `${Math.max(0, Math.min(1, h.score)) * 100}%` }} />
                </span>
              </div>
              <div className="muted small">{rel(h.path) || '(最上位)'}</div>
              <div className="ai-snippet">{h.snippet}</div>
            </button>
          ))}
      </div>
      {hits?.some((h) => h.kind === 'dir') && <div className="ai-hits-label">ファイル</div>}
      <div className="ai-hits">
        {hits
          ?.filter((h) => h.kind !== 'dir')
          .map((h) => (
            <button key={h.path} className="ai-hit" onClick={() => onOpenFile(h.path)}>
              <div className="ai-hit-head">
                <strong>{h.name}</strong>
                <span className="ai-score">
                  <span style={{ width: `${Math.max(0, Math.min(1, h.score)) * 100}%` }} />
                </span>
              </div>
              <div className="muted small">{rel(h.path)}</div>
              <div className="ai-snippet">{h.snippet}</div>
            </button>
          ))}
      </div>
    </>
  )
}

function SummaryTab({ selection }: { selection: FsEntry[] }): React.JSX.Element {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const job = useRef('')
  useEffect(
    () =>
      window.api.ai.onProgress((pr) => {
        if (pr.job === job.current && pr.token) setText((t) => t + pr.token)
      }),
    []
  )
  useEffect(
    () => () => {
      if (job.current) window.api.ai.cancel(job.current)
    },
    []
  )
  const run = async (): Promise<void> => {
    job.current = newJob()
    setText('')
    setError('')
    setBusy(true)
    try {
      const out = await window.api.ai.summarize(
        selection.map((s) => s.path),
        job.current
      )
      setText(out)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  if (!selection.length)
    return (
      <div className="empty">
        一覧で要約したいファイルを選んでから開いてください（Ctrl / Shift で複数選べます）
      </div>
    )
  return (
    <>
      <div className="ai-targets">
        {selection.slice(0, 8).map((s) => (
          <span key={s.path} className="chip">
            {s.name}
          </span>
        ))}
        {selection.length > 8 && <span className="muted">ほか {selection.length - 8} 件</span>}
        <span className="spacer" />
        {busy ? (
          <button className="btn small" onClick={() => window.api.ai.cancel(job.current)}>
            <Square size={12} /> 止める
          </button>
        ) : (
          <button className="btn small btn-primary" onClick={run}>
            <Sparkles size={13} /> 要約する
          </button>
        )}
      </div>
      {error && <div className="callout danger">{error}</div>}
      {(text || busy) && (
        <div className="ai-answer markdown doc">
          {text ? (
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
          ) : (
            <Loader2 size={16} className="spin" />
          )}
        </div>
      )}
    </>
  )
}

const GRANULARITY: { id: AiOrganizeGranularity; label: string }[] = [
  { id: 'coarse', label: '大まかに' },
  { id: 'normal', label: '標準' },
  { id: 'fine', label: '細かく' }
]

function OrganizeTab({
  dir,
  rootDir,
  hasChat,
  onChanged
}: {
  dir: string
  rootDir: string
  hasChat: boolean
  onChanged: () => void
}): React.JSX.Element {
  const toast = useToast()
  const [methodPick, setMethod] = useState<AiOrganizeMethod>('embed')
  const method: AiOrganizeMethod = hasChat ? methodPick : 'embed'
  const [granularity, setGranularity] = useState<AiOrganizeGranularity>('normal')
  const [groups, setGroups] = useState<AiOrganizeGroup[] | null>(null)
  const [skip, setSkip] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const job = useRef('')
  useEffect(
    () =>
      window.api.ai.onProgress((pr) => {
        if (pr.job === job.current && pr.current)
          setBusy(`内容を確認中… ${pr.done + 1}/${pr.total}`)
      }),
    []
  )
  const suggest = async (): Promise<void> => {
    job.current = newJob()
    setError('')
    setGroups(null)
    setBusy('内容を確認中…')
    try {
      const g = await window.api.ai.organize(dir, job.current, {
        method,
        granularity,
        root: rootDir
      })
      setGroups(g)
      setSkip(new Set())
      if (!g.length) setError('まとめられそうなファイルが見つかりませんでした')
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }
  const apply = async (): Promise<void> => {
    if (!groups) return
    const sep = dir.includes('\\') ? '\\' : '/'
    const base = dir.replace(/[\\/]+$/, '')
    const used = groups.filter((g) => !skip.has(g.folder))
    setBusy('移動しています…')
    try {
      const r = await window.api.organize({
        mkdirs: used.map((g) => base + sep + g.folder),
        moves: used.flatMap((g) =>
          g.files.map((f) => ({ from: base + sep + f, toDir: base + sep + g.folder, name: f }))
        )
      })
      toast(
        r.errors.length ? 'error' : 'success',
        `${r.moved} 件を移動しました${r.errors.length ? `（${r.errors.length} 件は失敗）` : ''}`
      )
      setGroups(null)
      onChanged()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }
  return (
    <>
      <div className="ai-targets">
        <span>
          対象: <strong>{basename(dir) || dir}</strong> の中のファイル
        </span>
        <span className="spacer" />
        <button className="btn small btn-primary" onClick={suggest} disabled={!!busy}>
          {busy ? <Loader2 size={13} className="spin" /> : <Sparkles size={13} />} 提案を作成
        </button>
      </div>
      <div className="ai-options">
        {hasChat && (
          <div className="seg small">
            <button
              className={method === 'embed' ? 'on' : ''}
              onClick={() => setMethod('embed')}
              title="内容の近さ (Embedding) だけでまとめます。速く、結果が安定します"
            >
              内容の近さでまとめる
            </button>
            <button
              className={method === 'chat' ? 'on' : ''}
              onClick={() => setMethod('chat')}
              title="要約用のモデルにフォルダ分けを考えてもらいます (遅め)"
            >
              AI に考えてもらう
            </button>
          </div>
        )}
        {method === 'embed' && (
          <div className="seg small" title="まとめる細かさ">
            {GRANULARITY.map((g) => (
              <button
                key={g.id}
                className={granularity === g.id ? 'on' : ''}
                onClick={() => setGranularity(g.id)}
              >
                {g.label}
              </button>
            ))}
          </div>
        )}
      </div>
      {busy && <div className="muted small">{busy}</div>}
      {error && <div className="callout danger">{error}</div>}
      {groups && groups.length > 0 && (
        <>
          <div className="ai-groups">
            {groups.map((g) => (
              <label key={g.folder} className={`ai-group ${skip.has(g.folder) ? 'off' : ''}`}>
                <input
                  type="checkbox"
                  checked={!skip.has(g.folder)}
                  onChange={() =>
                    setSkip((s) => {
                      const n = new Set(s)
                      if (n.has(g.folder)) n.delete(g.folder)
                      else n.add(g.folder)
                      return n
                    })
                  }
                />
                <div>
                  <div className="ai-group-head">
                    <FolderTree size={14} /> <strong>{g.folder}</strong>
                    <span className="muted small">{g.files.length} 件</span>
                  </div>
                  {g.reason && <div className="muted small">{g.reason}</div>}
                  <div className="ai-group-files">
                    {g.files.map((f) => (
                      <span key={f} className="chip">
                        {f}
                      </span>
                    ))}
                  </div>
                </div>
              </label>
            ))}
          </div>
          <div className="modal-foot">
            <span className="muted small">チェックしたフォルダを作って、ファイルを移動します</span>
            <button className="btn btn-primary small" onClick={apply} disabled={!!busy}>
              <Check size={13} /> この案で整理する
            </button>
          </div>
        </>
      )}
    </>
  )
}
