/**
 * ブランチと履歴の樹形図。ブランチの名札を押すと切り替え、コミットを選ぶと
 * 「ここからブランチを作る」「この時点を見る」「この時点に戻す」ができる
 */
import { useEffect, useMemo, useState } from 'react'
import {
  CornerUpLeft,
  Eye,
  GitBranch,
  GitBranchPlus,
  Globe,
  RotateCcw,
  Tag,
  Trash2,
  Undo2
} from 'lucide-react'
import {
  layoutGraph,
  type GitGraph as Graph,
  type GitRestoreMode,
  type GitStatus,
  type GraphCommit,
  type GraphRef
} from '../../../shared/git'
import { errorMessage } from '../lib/format'
import { useConfirm } from '../lib/confirm'

const ROW = 40
const LANE = 16
const COLORS = ['#3b82f6', '#16a34a', '#d97706', '#9333ea', '#dc2626', '#0891b2', '#db2777']
const color = (i: number): string => COLORS[i % COLORS.length]
const xOf = (i: number): number => 10 + i * LANE
/** 「3 日前」など (古いものは日付) */
function ago(iso: string): string {
  const t = new Date(iso).getTime()
  const s = Math.round((Date.now() - t) / 1000)
  if (!Number.isFinite(s)) return ''
  if (s < 60) return 'たった今'
  if (s < 3600) return `${Math.floor(s / 60)} 分前`
  if (s < 86400) return `${Math.floor(s / 3600)} 時間前`
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} 日前`
  return new Date(t).toLocaleDateString()
}

type Act = (label: string, fn: () => Promise<unknown>, done?: string) => Promise<boolean>

const RESTORE: { id: GitRestoreMode; label: string; desc: string; danger?: boolean }[] = [
  {
    id: 'restore',
    label: 'この時点の中身に戻す（おすすめ）',
    desc: 'ファイルをこの時点と同じ中身にして、「戻した」という新しいコミットを作ります。それまでの記録は残るので、あとからまた戻せます。'
  },
  {
    id: 'revert',
    label: 'このコミットの変更だけ打ち消す',
    desc: 'このコミットで行った変更だけを元に戻すコミットを作ります。後のコミットはそのまま残ります。'
  },
  {
    id: 'reset',
    label: 'この時点より後の記録を消して戻す',
    desc: 'ブランチをこの時点まで戻し、後のコミットを履歴から外します。消す前の状態は「backup/…」ブランチに自動で残します。プッシュ済みの記録を消すと、プッシュできなくなることがあります。',
    danger: true
  }
]

export function GitGraphView({
  root,
  status,
  busy,
  act
}: {
  root: string
  status: GitStatus
  busy: string | null
  act: Act
}): React.JSX.Element {
  const ask = useConfirm()
  const [graph, setGraph] = useState<Graph | null>(null)
  const [error, setError] = useState('')
  const [limit, setLimit] = useState(150)
  const [sel, setSel] = useState<string | null>(null)
  const [newName, setNewName] = useState('')
  const [mode, setMode] = useState<GitRestoreMode>('restore')
  const [panel, setPanel] = useState<'branch' | 'restore' | null>(null)
  const [topName, setTopName] = useState('')

  // 状態が変わるたび (操作のあと) に読み直す
  useEffect(() => {
    let alive = true
    window.api.git
      .graph(root, limit)
      .then((g) => alive && (setGraph(g), setError('')))
      .catch((e) => alive && setError(errorMessage(e)))
    return () => {
      alive = false
    }
  }, [root, status, limit])

  const rows = useMemo(() => (graph ? layoutGraph(graph.commits) : []), [graph])
  const width = Math.min(8, Math.max(1, ...rows.map((r) => r.width)))
  const svgW = xOf(width - 1) + 12
  const locals = useMemo(
    () =>
      (graph?.commits.flatMap((c) => c.refs.filter((r) => r.kind === 'local')) ?? []).sort(
        // 自動で残した backup/ は後ろに
        (a, b) => Number(a.name.startsWith('backup/')) - Number(b.name.startsWith('backup/'))
      ),
    [graph]
  )

  const pick = (h: string): void => {
    setSel((s) => (s === h ? null : h))
    setPanel(null)
    setNewName('')
    setMode('restore')
  }

  const switchTo = (r: GraphRef): void => {
    if (r.current || busy) return
    const name = r.kind === 'remote' ? r.name.replace(/^[^/]+\//, '') : r.name
    void act(
      'ブランチの切り替え',
      () => window.api.git.switchBranch(root, r.name, false),
      `「${name}」に切り替えました`
    )
  }

  const removeBranch = async (r: GraphRef): Promise<void> => {
    if (
      !(await ask({
        title: 'ブランチを消す',
        message: `「${r.name}」を消しますか？\nほかのブランチに取り込まれていない記録があるときは消しません。`,
        okLabel: '消す',
        danger: true
      }))
    )
      return
    void act('ブランチの削除', () => window.api.git.deleteBranch(root, r.name))
  }

  const doRestore = async (c: GraphCommit): Promise<void> => {
    const m = RESTORE.find((x) => x.id === mode)!
    if (
      m.danger &&
      !(await ask({
        title: '後の記録を消して戻す',
        message: `「${c.subject}」の時点まで戻し、それより後のコミットを履歴から外します。\n消す前の状態は backup/ ブランチに残します。続けますか？`,
        okLabel: '戻す',
        danger: true
      }))
    )
      return
    if (await act('前の状態に戻す', () => window.api.git.restore(root, c.hash, mode))) {
      setSel(null)
      setPanel(null)
    }
  }

  const chip = (r: GraphRef): React.JSX.Element => {
    const Icon = r.kind === 'tag' ? Tag : r.kind === 'remote' ? Globe : GitBranch
    const can = r.kind !== 'tag' && !r.current
    return (
      <span key={r.kind + r.name} className={`gg-ref ${r.kind} ${r.current ? 'current' : ''}`}>
        <button
          className="gg-ref-main"
          disabled={!can || !!busy}
          title={
            r.current
              ? 'いま使っているブランチ'
              : r.kind === 'tag'
                ? 'タグ'
                : r.kind === 'remote'
                  ? `押すと「${r.name.replace(/^[^/]+\//, '')}」として手元に取り込み、切り替えます`
                  : '押すとこのブランチに切り替えます'
          }
          onClick={(e) => {
            e.stopPropagation()
            switchTo(r)
          }}
        >
          <Icon size={11} />
          {r.name}
        </button>
        {r.kind === 'local' && !r.current && (
          <button
            className="gg-ref-x"
            title="このブランチを消す"
            disabled={!!busy}
            onClick={(e) => {
              e.stopPropagation()
              void removeBranch(r)
            }}
          >
            <Trash2 size={10} />
          </button>
        )}
      </span>
    )
  }

  if (error) return <div className="callout danger">{error}</div>
  if (!graph) return <p className="muted small-text">読み込み中…</p>
  if (!graph.commits.length) return <p className="muted small-text">まだコミットがありません。</p>

  return (
    <div className="gg">
      <div className="gg-top">
        <input
          className="input"
          value={topName}
          onChange={(e) => setTopName(e.target.value)}
          placeholder="新しいブランチ名（いまの位置から作る）"
          spellCheck={false}
        />
        <button
          className="btn small"
          disabled={!!busy || !topName.trim()}
          onClick={async () => {
            if (
              await act(
                'ブランチの作成',
                () => window.api.git.switchBranch(root, topName.trim(), true),
                `「${topName.trim()}」を作って切り替えました`
              )
            )
              setTopName('')
          }}
        >
          <GitBranchPlus size={13} /> 作って切り替え
        </button>
      </div>

      {graph.detached && (
        <div className="gg-detached">
          <Eye size={14} />
          <span>
            過去の時点を見ています（ブランチから外れた状態）。戻るブランチを押してください：
          </span>
          {locals.slice(0, 6).map((r) => (
            <button
              key={r.name}
              className="btn small"
              disabled={!!busy}
              onClick={() => switchTo(r)}
            >
              <CornerUpLeft size={12} /> {r.name}
            </button>
          ))}
        </div>
      )}

      <p className="muted small-text gg-hint">
        名札を押すとそのブランチに切り替えます。コミットを押すと、そこからブランチを作ったり、その時点に戻したりできます。
      </p>

      <div className="gg-list">
        {graph.commits.map((c, i) => {
          const r = rows[i]
          const isHead = c.hash === graph.head
          const open = sel === c.hash
          return (
            <div key={c.hash} className={`gg-item ${open ? 'open' : ''}`}>
              <div
                className={`gg-row ${isHead ? 'head' : ''}`}
                role="button"
                tabIndex={0}
                onClick={() => pick(c.hash)}
                onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && pick(c.hash)}
              >
                <svg className="gg-svg" width={svgW} height={ROW} aria-hidden>
                  {r.ins.map((k) => (
                    <path
                      key={`i${k}`}
                      d={`M${xOf(k)} 0 C${xOf(k)} ${ROW / 4} ${xOf(r.col)} ${ROW / 4} ${xOf(r.col)} ${ROW / 2}`}
                      stroke={color(k)}
                    />
                  ))}
                  {r.lines.map((l, k) =>
                    l.parent ? (
                      <path
                        key={`p${k}`}
                        d={`M${xOf(r.col)} ${ROW / 2} C${xOf(r.col)} ${(ROW * 3) / 4} ${xOf(l.to)} ${(ROW * 3) / 4} ${xOf(l.to)} ${ROW}`}
                        stroke={color(l.to)}
                      />
                    ) : (
                      <path
                        key={`l${k}`}
                        d={`M${xOf(l.from)} 0 L${xOf(l.to)} ${ROW}`}
                        stroke={color(l.to)}
                      />
                    )
                  )}
                  <circle
                    cx={xOf(r.col)}
                    cy={ROW / 2}
                    r={isHead ? 6 : 4.5}
                    fill={isHead ? 'var(--card)' : color(r.col)}
                    stroke={color(r.col)}
                    strokeWidth={isHead ? 3 : 0}
                  />
                </svg>
                <div className="gg-main">
                  <div className="gg-line1">
                    {c.refs.map(chip)}
                    <span className="gg-subject" title={c.subject}>
                      {c.subject}
                    </span>
                  </div>
                  <div className="gg-meta">
                    <span className="mono-text">{c.short}</span>・{c.author}・
                    <span title={new Date(c.date).toLocaleString()}>{ago(c.date)}</span>
                    {isHead && <span className="gg-here">いまの位置</span>}
                  </div>
                </div>
              </div>

              {open && (
                <div className="gg-actions" style={{ marginLeft: svgW }}>
                  <div className="gg-btns">
                    <button
                      className={`btn small ${panel === 'branch' ? 'on' : ''}`}
                      onClick={() => setPanel(panel === 'branch' ? null : 'branch')}
                    >
                      <GitBranchPlus size={13} /> ここからブランチを作る
                    </button>
                    {!isHead && (
                      <button
                        className="btn small"
                        disabled={!!busy}
                        title="ファイルをこの時点の中身にして見る（あとで元のブランチに戻れます）"
                        onClick={() =>
                          void act('その時点を見る', () => window.api.git.viewAt(root, c.hash))
                        }
                      >
                        <Eye size={13} /> この時点を見る
                      </button>
                    )}
                    <button
                      className={`btn small ${panel === 'restore' ? 'on' : ''}`}
                      onClick={() => setPanel(panel === 'restore' ? null : 'restore')}
                    >
                      <RotateCcw size={13} /> この時点に戻す…
                    </button>
                  </div>

                  {panel === 'branch' && (
                    <div className="key-row">
                      <input
                        className="input"
                        autoFocus
                        value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        placeholder="新しいブランチ名（例: fix/old-version）"
                        spellCheck={false}
                      />
                      <button
                        className="btn small btn-primary"
                        disabled={!!busy || !newName.trim() || graph.dirty}
                        title={graph.dirty ? 'コミットしていない変更があります' : undefined}
                        onClick={async () => {
                          if (
                            await act('ブランチの作成', () =>
                              window.api.git.branchAt(root, newName.trim(), c.hash)
                            )
                          )
                            pick(c.hash)
                        }}
                      >
                        作って切り替え
                      </button>
                    </div>
                  )}

                  {panel === 'restore' && (
                    <div className="gg-restore">
                      {RESTORE.map((m) => (
                        <label
                          key={m.id}
                          className={`gg-mode ${mode === m.id ? 'on' : ''} ${m.danger ? 'danger' : ''}`}
                        >
                          <input
                            type="radio"
                            checked={mode === m.id}
                            onChange={() => setMode(m.id)}
                          />
                          <span>
                            <b>{m.label}</b>
                            <small>{m.desc}</small>
                          </span>
                        </label>
                      ))}
                      {graph.dirty && (
                        <p className="callout warn small-text">
                          コミットしていない変更があります。先にコミットするか、変更を取り消してから戻してください。
                        </p>
                      )}
                      <div className="gg-btns">
                        <span className="spacer" />
                        <button
                          className={`btn small ${mode === 'reset' ? 'btn-danger' : 'btn-primary'}`}
                          disabled={
                            !!busy ||
                            graph.dirty ||
                            (mode === 'reset' && (graph.detached || isHead)) ||
                            (mode === 'restore' && isHead)
                          }
                          onClick={() => void doRestore(c)}
                        >
                          <Undo2 size={13} />{' '}
                          {RESTORE.find((m) => m.id === mode)!.label.replace('（おすすめ）', '')}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>
      {graph.more && (
        <button className="btn small gg-more" onClick={() => setLimit((l) => l + 150)}>
          もっと古い記録を見る
        </button>
      )}
    </div>
  )
}
