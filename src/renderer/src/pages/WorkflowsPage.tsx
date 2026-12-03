/** ワークフロー: 一覧 (オンオフ)・監視フォルダ・実行履歴・編集 */
import { useState } from 'react'
import {
  Copy,
  Download,
  Eye,
  FolderPlus,
  FolderSync,
  History,
  LayoutTemplate,
  Pencil,
  Play,
  Plus,
  Star,
  Trash2,
  Upload,
  Workflow as WorkflowIcon,
  X
} from 'lucide-react'
import type { Workflow, WorkflowRun, WorkflowState } from '../../../shared/workflow'
import { WorkflowEditor, Switch } from '../components/WorkflowEditor'
import {
  blankWorkflow,
  flowLine,
  newId,
  permsOf,
  problemsOf,
  RUN_LABEL,
  TEMPLATES,
  timeAgo,
  useWorkflowData
} from '../lib/workflows'
import { usePlaces } from '../lib/places'
import { errorMessage } from '../lib/format'
import { useToast } from '../lib/toast'

type Tab = 'flows' | 'folders' | 'runs'

const short = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p

function RunList({
  runs,
  state
}: {
  runs: WorkflowRun[]
  state: WorkflowState | null
}): React.JSX.Element {
  const [open, setOpen] = useState<string | null>(null)
  if (!runs.length) return <div className="empty">まだ実行の記録はありません</div>
  return (
    <div className="wf-runs">
      {runs.map((r) => (
        <div key={r.id} className={`wf-run ${open === r.id ? 'open' : ''}`}>
          <button className="wf-run-head" onClick={() => setOpen(open === r.id ? null : r.id)}>
            <span className={`wf-status ${r.status}`}>{RUN_LABEL[r.status]}</span>
            <b>{state?.workflows.find((w) => w.id === r.workflowId)?.name ?? r.name}</b>
            {r.dryRun && <span className="badge">試し</span>}
            <span className="muted small">{r.cause}</span>
            <span className="spacer" />
            <span className="muted small">
              {new Date(r.startedAt).toLocaleString()}
              {r.endedAt ? `・${((r.endedAt - r.startedAt) / 1000).toFixed(1)} 秒` : ''}
            </span>
          </button>
          {open === r.id && (
            <div className="wf-run-body">
              {r.steps.map((s, i) => (
                <div key={i} className={`wf-run-step ${s.status}`}>
                  <span className="wf-run-mark">
                    {s.status === 'ok' ? '✓' : s.status === 'error' ? '✕' : '–'}
                  </span>
                  <b>{s.label}</b>
                  <pre>{s.message}</pre>
                  <span className="muted small">{s.ms ? `${s.ms} ms` : ''}</span>
                </div>
              ))}
              {r.files.length > 0 && (
                <div className="muted small wf-run-files">
                  対象: {r.files.map(short).join(', ')}
                </div>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

function Folders({ state }: { state: WorkflowState }): React.JSX.Element {
  const toast = useToast()
  const places = usePlaces()
  const save = (list: WorkflowState['folders']): void => {
    window.api.workflows.saveFolders(list).catch((e) => toast('error', errorMessage(e)))
  }
  const add = (path: string): void => {
    if (state.folders.some((f) => f.path.toLowerCase() === path.toLowerCase()))
      return toast('info', 'すでに登録されています')
    save([...state.folders, { id: newId(), path }])
  }
  const usedBy = (id: string): Workflow[] =>
    state.workflows.filter((w) => 'folderId' in w.trigger && w.trigger.folderId === id)
  const favs = places.favorites.filter(
    (p) => !state.folders.some((f) => f.path.toLowerCase() === p.toLowerCase())
  )

  return (
    <div className="card wf-folders">
      <div className="card-title row">
        <span>
          <FolderSync size={13} /> 監視フォルダ（この中の変化だけをきっかけにできます）
        </span>
        <button
          className="btn small"
          onClick={async () => {
            const d = await window.api.selectFolder('監視するフォルダを選ぶ')
            if (d) add(d)
          }}
        >
          <FolderPlus size={13} /> フォルダを追加
        </button>
      </div>
      {favs.length > 0 && (
        <div className="wf-fav-add">
          <span className="muted small">★ から追加:</span>
          {favs.slice(0, 8).map((p) => (
            <button key={p} className="btn small" onClick={() => add(p)} title={p}>
              <Star size={11} /> {short(p)}
            </button>
          ))}
        </div>
      )}
      {!state.folders.length && <div className="empty">監視フォルダはまだありません</div>}
      {state.folders.map((f) => {
        const used = usedBy(f.id)
        const live = state.watching.includes(f.id)
        return (
          <div key={f.id} className="wf-folder-row">
            <Switch
              on={!f.paused}
              title={f.paused ? '一時停止中' : '有効'}
              onChange={(on) =>
                save(state.folders.map((x) => (x.id === f.id ? { ...x, paused: !on } : x)))
              }
            />
            <div className="wf-folder-main">
              <b>{short(f.path)}</b>
              <div className="muted small">{f.path}</div>
            </div>
            <span className={`badge ${live ? 'ok' : ''}`}>
              {f.paused
                ? '一時停止'
                : live
                  ? '監視中'
                  : used.some((w) => w.enabled)
                    ? '見つかりません'
                    : '待機（使用中のオンのワークフローなし）'}
            </span>
            <div className="muted small wf-folder-used">
              {used.length ? `使用: ${used.map((w) => w.name).join('、')}` : '使用: なし'}
            </div>
            <label
              className="wf-check small"
              title="アプリを閉じていた間に変わったファイルも、起動時に処理します"
            >
              <input
                type="checkbox"
                checked={!!f.catchUp}
                onChange={(e) =>
                  save(
                    state.folders.map((x) =>
                      x.id === f.id ? { ...x, catchUp: e.target.checked } : x
                    )
                  )
                }
              />
              起動時に取りこぼしも処理
            </label>
            <button
              className="btn-icon small ghost danger"
              title="登録を外す（フォルダは消えません）"
              onClick={() => {
                if (
                  used.length &&
                  !confirm(`「${used.map((w) => w.name).join('、')}」で使っています。外しますか？`)
                )
                  return
                save(state.folders.filter((x) => x.id !== f.id))
              }}
            >
              <X size={13} />
            </button>
          </div>
        )
      })}
    </div>
  )
}

export function WorkflowsPage(): React.JSX.Element {
  const toast = useToast()
  const { state, runs } = useWorkflowData()
  const [tab, setTab] = useState<Tab>('flows')
  const [editing, setEditing] = useState<Workflow | null>(null)
  const [showTemplates, setShowTemplates] = useState(false)

  if (editing)
    return (
      <div className="page wf-page">
        <WorkflowEditor
          key={editing.id}
          initial={editing}
          state={state}
          runs={runs}
          onBack={() => setEditing(null)}
          onSaved={() => {}}
        />
      </div>
    )

  const list = state?.workflows ?? []
  const lastRun = (id: string): WorkflowRun | undefined =>
    runs.find((r) => r.workflowId === id && !r.dryRun)

  const toggle = async (w: Workflow, on: boolean): Promise<void> => {
    if (on) {
      const p = problemsOf(w, state)
      if (p.size) {
        toast('error', `オンにする前に: ${[...p.values()][0]}`)
        setEditing(w)
        return
      }
    }
    await window.api.workflows.setEnabled(w.id, on).catch((e) => toast('error', errorMessage(e)))
  }

  return (
    <div className="page wf-page">
      <div className="tabbar app-drag">
        <span className="page-title">ワークフロー</span>
        <div className="seg">
          <button className={tab === 'flows' ? 'on' : ''} onClick={() => setTab('flows')}>
            <WorkflowIcon size={13} /> 一覧
          </button>
          <button className={tab === 'folders' ? 'on' : ''} onClick={() => setTab('folders')}>
            <FolderSync size={13} /> 監視フォルダ
          </button>
          <button className={tab === 'runs' ? 'on' : ''} onClick={() => setTab('runs')}>
            <History size={13} /> 実行履歴
          </button>
        </div>
        <span className="spacer" />
        {tab === 'flows' && (
          <>
            <span className="muted small">{list.filter((w) => w.enabled).length} 件が動作中</span>
            <button
              className="btn small"
              onClick={async () => {
                try {
                  const w = await window.api.workflows.importFile()
                  if (!w) return
                  const perms = permsOf(w)
                  toast(
                    'info',
                    `「${w.name}」を読み込みました（オフ）。${perms.length ? `使う機能: ${perms.join('・')}。` : ''}内容と監視フォルダを確かめてからオンにしてください`
                  )
                  setEditing(w)
                } catch (e) {
                  toast('error', errorMessage(e))
                }
              }}
            >
              <Download size={13} /> 読み込む
            </button>
            <button
              className={`btn small ${showTemplates ? 'on' : ''}`}
              onClick={() => setShowTemplates((v) => !v)}
            >
              <LayoutTemplate size={13} /> テンプレート
            </button>
            <button className="btn small btn-primary" onClick={() => setEditing(blankWorkflow())}>
              <Plus size={13} /> 新規作成
            </button>
          </>
        )}
      </div>

      <div className="wf-scroll">
        {tab === 'flows' && (
          <>
            {showTemplates && (
              <div className="wf-templates">
                {TEMPLATES.map((t) => (
                  <button
                    key={t.id}
                    className="card wf-template"
                    onClick={() => {
                      setShowTemplates(false)
                      setEditing(t.make())
                    }}
                  >
                    <b>{t.label}</b>
                    <span className="muted small">{t.desc}</span>
                  </button>
                ))}
              </div>
            )}
            <div className="card wf-list">
              {!state ? (
                <div className="empty">読み込み中…</div>
              ) : !list.length ? (
                <div className="empty wf-empty">
                  <WorkflowIcon size={28} />
                  <div>
                    <b>ワークフローはまだありません</b>
                    <p className="muted small">
                      「ファイルが追加された → 移動 → git commit → push →
                      通知」のような流れを、部品を並べて作れます。
                      アプリを開いている間だけ動きます。
                    </p>
                  </div>
                  <div className="wf-empty-actions">
                    <button className="btn small" onClick={() => setShowTemplates(true)}>
                      <LayoutTemplate size={13} /> テンプレートから
                    </button>
                    <button
                      className="btn small btn-primary"
                      onClick={() => setEditing(blankWorkflow())}
                    >
                      <Plus size={13} /> 新規作成
                    </button>
                  </div>
                </div>
              ) : (
                list.map((w) => {
                  const r = lastRun(w.id)
                  const folder =
                    'folderId' in w.trigger
                      ? state.folders.find((f) => f.id === w.trigger.folderId)
                      : undefined
                  const bad = problemsOf(w, state)
                  return (
                    <div key={w.id} className="wf-row" onDoubleClick={() => setEditing(w)}>
                      <Switch
                        on={w.enabled}
                        onChange={(on) => void toggle(w, on)}
                        title={w.enabled ? 'オン' : 'オフ'}
                      />
                      <div className="wf-row-main">
                        <b>{w.name}</b>
                        <div className="wf-flow">{flowLine(w)}</div>
                        {bad.size > 0 && (
                          <div className="wf-row-warn small">{[...bad.values()][0]}</div>
                        )}
                      </div>
                      <div className="wf-row-last small">
                        {r ? (
                          <>
                            <span className={`wf-status ${r.status}`}>{RUN_LABEL[r.status]}</span>
                            <span className="muted">{timeAgo(r.startedAt)}</span>
                          </>
                        ) : (
                          <span className="muted">未実行</span>
                        )}
                      </div>
                      <div className="muted small wf-row-folder" title={folder?.path}>
                        {folder ? short(folder.path) : '—'}
                      </div>
                      <div className="wf-row-tools">
                        <button
                          className="btn-icon small ghost"
                          title="試しに実行（ファイルは変えない）"
                          onClick={() =>
                            window.api.workflows
                              .run(w.id, true)
                              .then((x) =>
                                toast(
                                  'info',
                                  `試しに実行: ${RUN_LABEL[x.status]}（実行履歴に詳細）`
                                )
                              )
                              .catch((e) => toast('error', errorMessage(e)))
                          }
                        >
                          <Eye size={14} />
                        </button>
                        <button
                          className="btn-icon small ghost"
                          title="今すぐ実行"
                          disabled={bad.size > 0}
                          onClick={() =>
                            window.api.workflows
                              .run(w.id, false)
                              .then((x) =>
                                toast(
                                  x.status === 'error' ? 'error' : 'success',
                                  `実行: ${RUN_LABEL[x.status]}`
                                )
                              )
                              .catch((e) => toast('error', errorMessage(e)))
                          }
                        >
                          <Play size={14} />
                        </button>
                        <button
                          className="btn-icon small ghost"
                          title="編集"
                          onClick={() => setEditing(w)}
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          className="btn-icon small ghost"
                          title="複製"
                          onClick={() =>
                            window.api.workflows
                              .save({
                                ...w,
                                id: newId(),
                                name: `${w.name} のコピー`,
                                enabled: false
                              })
                              .catch((e) => toast('error', errorMessage(e)))
                          }
                        >
                          <Copy size={14} />
                        </button>
                        <button
                          className="btn-icon small ghost"
                          title="書き出す（共有用のファイル）"
                          onClick={() =>
                            window.api.workflows
                              .exportFile(w.id)
                              .then((p) => p && toast('success', `書き出しました: ${p}`))
                              .catch((e) => toast('error', errorMessage(e)))
                          }
                        >
                          <Upload size={14} />
                        </button>
                        <button
                          className="btn-icon small ghost danger"
                          title="削除"
                          onClick={() => {
                            if (confirm(`「${w.name}」を削除しますか？`))
                              window.api.workflows
                                .remove(w.id)
                                .catch((e) => toast('error', errorMessage(e)))
                          }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          </>
        )}
        {tab === 'folders' && state && <Folders state={state} />}
        {tab === 'runs' && (
          <div className="card">
            <RunList runs={runs} state={state} />
          </div>
        )}
      </div>
    </div>
  )
}
