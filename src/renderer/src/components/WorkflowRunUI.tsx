/**
 * ワークフローの実行まわりの部品:
 * 実行時の入力フォーム・承認待ちのカード・実行履歴 (途中から再実行)
 */
import { useState } from 'react'
import {
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsRight,
  ExternalLink,
  File,
  FolderOpen,
  ListChecks,
  Play,
  RotateCcw,
  Square,
  StepForward,
  X
} from 'lucide-react'
import type { RunOptions, Workflow, WorkflowRun, WorkflowState } from '../../../shared/workflow'
import { needsInputs, RUN_LABEL, timeAgo } from '../lib/workflows'
import { errorMessage } from '../lib/format'
import { useToast } from '../lib/toast'
import { REVIEW_OPEN_EVENT } from './ReviewDialog'
import { AskFields, initialAsks, missingAsk, saveAsks, type AskValues } from './AskFields'
import { askedFields } from '../../../shared/workflow'

const short = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p
const parentOf = (p: string): string => p.replace(/[\\/][^\\/]*$/, '')

/* ---------------- 手順のあとのファイル ---------------- */

/** ファイルの一覧。押すと onShow (なければエクスプローラーで表示) */
export function RunFiles({
  files,
  count,
  onShow
}: {
  files: string[]
  count?: number
  onShow?: (path: string) => void
}): React.JSX.Element {
  const toast = useToast()
  const reveal = (p: string): void => {
    window.api.revealInFolder(p).catch((e) => toast('error', errorMessage(e)))
  }
  if (!files.length) return <div className="muted small">対象のファイルはありません</div>
  return (
    <div className="wf-files">
      {files.map((f) => (
        <div key={f} className="wf-file">
          <button
            className="wf-file-main"
            title={onShow ? 'File Hub で表示' : 'エクスプローラーで表示'}
            onClick={() => (onShow ? onShow(f) : reveal(f))}
          >
            <File size={13} />
            <span className="wf-file-name">{short(f)}</span>
            <span className="wf-file-dir">{parentOf(f)}</span>
          </button>
          <button
            className="btn-icon small ghost"
            title="アプリで開く"
            onClick={() => window.api.openPath(f).catch((e) => toast('error', errorMessage(e)))}
          >
            <ExternalLink size={12} />
          </button>
          {onShow && (
            <button
              className="btn-icon small ghost"
              title="エクスプローラーで表示"
              onClick={() => reveal(f)}
            >
              <FolderOpen size={12} />
            </button>
          )}
        </div>
      ))}
      {count !== undefined && count > files.length && (
        <div className="muted small">ほか {count - files.length} 件</div>
      )}
    </div>
  )
}

/** 手順の結果のファイル (開け閉めできる) */
function StepFiles({ files, count }: { files: string[]; count?: number }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <div className="wf-step-files">
      <button className="wf-files-toggle" onClick={() => setOpen((o) => !o)}>
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        ファイル {count ?? files.length} 件
      </button>
      {open && <RunFiles files={files} count={count} />}
    </div>
  )
}

/** 丸ボタンから実行したあとに出す、結果のカード */
export function RunResultCard({
  run,
  onShow,
  onClose
}: {
  run: WorkflowRun
  onShow: (path: string) => void
  onClose: () => void
}): React.JSX.Element {
  const last = run.steps.at(-1)
  const files = run.result ?? []
  return (
    <div className="wf-result-card" role="dialog" aria-label="ワークフローの結果">
      <div className="wf-result-head">
        <span className={`wf-status ${run.status}`}>{RUN_LABEL[run.status]}</span>
        <b>{run.name}</b>
        {run.dryRun && <span className="badge">試し</span>}
        <span className="spacer" />
        <button className="btn-icon small ghost" title="閉じる" onClick={onClose}>
          <X size={14} />
        </button>
      </div>
      {run.status === 'ok' ? (
        <>
          <div className="muted small">
            残ったファイル {run.resultCount ?? files.length} 件
            {run.dryRun ? '（試しに実行なので、移動・作成はしていません）' : ''}
          </div>
          <RunFiles files={files} count={run.resultCount} onShow={onShow} />
        </>
      ) : (
        <pre className="wf-result-msg">{last?.message}</pre>
      )}
    </div>
  )
}

/* ---------------- 実行する (入力が必要なら聞く) ---------------- */

interface Pending {
  w: Workflow
  o: RunOptions
}

/** 実行ボタンから呼ぶ。入力が必要なワークフローは、フォームを出してから実行する */
export function useRunLauncher(): {
  launch: (w: Workflow, o?: RunOptions) => void
  dialog: React.JSX.Element | null
} {
  const toast = useToast()
  const [pending, setPending] = useState<Pending | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [asks, setAsks] = useState<AskValues>({})

  const start = (w: Workflow, o: RunOptions): void => {
    window.api.workflows
      .run(w.id, o)
      .then((r) =>
        toast(
          r.status === 'error' ? 'error' : 'info',
          `${o.dry ? '試しに実行' : o.stepMode ? 'ステップ実行' : '実行'}を始めました: ${w.name}`
        )
      )
      .catch((e) => toast('error', errorMessage(e)))
  }
  const launch = (w: Workflow, o: RunOptions = {}): void => {
    // 手動のときだけ聞く (自動のきっかけのものは設定の値で動かす)
    const asking = w.trigger.type === 'manual' && askedFields(w.steps).length > 0
    if (!needsInputs(w) && !asking) return start(w, o)
    const t = w.trigger
    if (t.type !== 'manual') return
    setValues(Object.fromEntries((t.inputs ?? []).map((i) => [i.key, i.default])))
    setAsks(initialAsks(w))
    setPending({ w, o })
  }

  let dialog: React.JSX.Element | null = null
  if (pending && pending.w.trigger.type === 'manual') {
    const inputs = pending.w.trigger.inputs ?? []
    const askMissing = missingAsk(pending.w, asks)
    const missing = inputs.some((i) => !values[i.key]?.trim()) || !!askMissing
    const submit = (): void => {
      if (missing) return
      const hasAsk = Object.keys(asks).length > 0
      if (hasAsk) saveAsks(pending.w, asks)
      start(pending.w, { ...pending.o, inputs: values, fields: hasAsk ? asks : undefined })
      setPending(null)
    }
    dialog = (
      <div
        className="modal-backdrop"
        onMouseDown={(e) => e.target === e.currentTarget && setPending(null)}
      >
        <div className="modal wf-run-dialog">
          <div className="modal-head">
            <h2>
              {pending.o.dry ? '試しに実行' : pending.o.stepMode ? 'ステップ実行' : '実行'}:{' '}
              {pending.w.name}
            </h2>
            <button className="btn-icon small" onClick={() => setPending(null)}>
              <X size={16} />
            </button>
          </div>
          <div className="modal-body">
            <AskFields w={pending.w} values={asks} onChange={setAsks} onEnter={submit} />
            {inputs.map((i) => (
              <div key={i.key} className="wf-field">
                <label>{i.label || i.key}</label>
                <div className="wf-path">
                  <input
                    className="input small"
                    value={values[i.key] ?? ''}
                    autoFocus={i === inputs[0]}
                    onChange={(e) => setValues({ ...values, [i.key]: e.target.value })}
                    onKeyDown={(e) => e.key === 'Enter' && submit()}
                  />
                  {i.kind === 'folder' && (
                    <button
                      className="btn small"
                      onClick={async () => {
                        const d = await window.api.selectFolder(i.label)
                        if (d) setValues({ ...values, [i.key]: d })
                      }}
                    >
                      <FolderOpen size={13} /> 選ぶ…
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
          <div className="modal-foot">
            <span className="spacer" />
            <button className="btn" onClick={() => setPending(null)}>
              やめる
            </button>
            <button className="btn btn-primary" disabled={missing} onClick={submit}>
              <Play size={13} /> 実行
            </button>
          </div>
        </div>
      </div>
    )
  }
  return { launch, dialog }
}

/* ---------------- 承認待ち・ステップ実行のカード ---------------- */

export function GateCards({
  runs,
  workflowId
}: {
  runs: WorkflowRun[]
  workflowId?: string
}): React.JSX.Element | null {
  const toast = useToast()
  const waiting = runs.filter(
    (r) => r.gates?.length && (!workflowId || r.workflowId === workflowId)
  )
  if (!waiting.length) return null
  const decide = (r: WorkflowRun, gateId: string, d: 'ok' | 'stop' | 'all'): void => {
    window.api.workflows.decide(r.id, gateId, d).catch((e) => toast('error', errorMessage(e)))
  }
  return (
    <div className="wf-gates">
      {waiting.flatMap((r) =>
        (r.gates ?? []).map((g) => (
          <div key={g.id} className={`wf-gate card ${g.kind}`}>
            <div className="wf-gate-main">
              <div className="wf-gate-kind small">
                {g.kind === 'step'
                  ? 'ステップ実行'
                  : g.kind === 'guard'
                    ? '自動実行の確認'
                    : g.kind === 'review'
                      ? '予定の確認待ち'
                      : '承認待ち'}
                ・{r.name}
                {g.deadline
                  ? `・${Math.max(0, Math.round((g.deadline - Date.now()) / 60000))} 分後に自動で決定`
                  : ''}
              </div>
              <b>{g.message}</b>
              <div className="muted small">
                {timeAgo(g.since)}から待っています・対象 {r.files.length} 件
              </div>
            </div>
            {g.kind === 'step' ? (
              <>
                <button className="btn small btn-primary" onClick={() => decide(r, g.id, 'ok')}>
                  <StepForward size={13} /> 次へ
                </button>
                <button className="btn small" onClick={() => decide(r, g.id, 'all')}>
                  <ChevronsRight size={13} /> 最後まで
                </button>
                <button className="btn small" onClick={() => decide(r, g.id, 'stop')}>
                  <Square size={12} /> 止める
                </button>
              </>
            ) : g.kind === 'review' ? (
              <>
                <button
                  className="btn small btn-primary"
                  onClick={() =>
                    window.dispatchEvent(new CustomEvent(REVIEW_OPEN_EVENT, { detail: g.id }))
                  }
                >
                  <ListChecks size={13} /> 確かめる
                </button>
                <button className="btn small" onClick={() => decide(r, g.id, 'stop')}>
                  <X size={13} /> 止める
                </button>
              </>
            ) : (
              <>
                <button className="btn small btn-primary" onClick={() => decide(r, g.id, 'ok')}>
                  <Check size={13} /> 承認
                </button>
                <button className="btn small" onClick={() => decide(r, g.id, 'stop')}>
                  <X size={13} /> 却下
                </button>
              </>
            )}
          </div>
        ))
      )}
    </div>
  )
}

/* ---------------- 実行履歴 ---------------- */

export function RunList({
  runs,
  state
}: {
  runs: WorkflowRun[]
  state: WorkflowState | null
}): React.JSX.Element {
  const toast = useToast()
  const [open, setOpen] = useState<string | null>(null)
  if (!runs.length) return <div className="empty">まだ実行の記録はありません</div>
  const rerun = (r: WorkflowRun, index: number, stepMode: boolean): void => {
    window.api.workflows
      .rerun(r.id, index, stepMode)
      .then(() => toast('info', '途中から実行し直しています'))
      .catch((e) => toast('error', errorMessage(e)))
  }
  return (
    <div className="wf-runs">
      {runs.map((r) => {
        const live = r.status === 'running' || r.status === 'waiting'
        return (
          <div key={r.id} className={`wf-run ${open === r.id ? 'open' : ''}`}>
            <button className="wf-run-head" onClick={() => setOpen(open === r.id ? null : r.id)}>
              <span className={`wf-status ${r.status}`}>{RUN_LABEL[r.status]}</span>
              <b>{state?.workflows.find((w) => w.id === r.workflowId)?.name ?? r.name}</b>
              {r.dryRun && <span className="badge">試し</span>}
              {r.stepMode && <span className="badge">ステップ</span>}
              <span className="muted small">{r.cause}</span>
              <span className="spacer" />
              <span className="muted small">
                {new Date(r.startedAt).toLocaleString()}
                {r.endedAt ? `・${((r.endedAt - r.startedAt) / 1000).toFixed(1)} 秒` : ''}
              </span>
            </button>
            {open === r.id && (
              <div className="wf-run-body">
                {live && (
                  <div>
                    <button className="btn small" onClick={() => window.api.workflows.cancel(r.id)}>
                      <Square size={12} /> この実行を止める
                    </button>
                  </div>
                )}
                {r.steps.map((s, i) => (
                  <div key={i} className={`wf-run-step ${s.status}`}>
                    <span className="wf-run-mark">
                      {s.status === 'ok' ? '✓' : s.status === 'error' ? '✕' : '–'}
                    </span>
                    <b>
                      {s.lane ? <span className="wf-lane-tag">レーン {s.lane}</span> : null}
                      {s.label}
                    </b>
                    <pre>{s.message}</pre>
                    {s.files && <StepFiles files={s.files} count={s.fileCount} />}
                    <span className="wf-run-tools">
                      {s.ms ? <span className="muted small">{s.ms} ms</span> : null}
                      {s.index !== undefined && r.snaps?.[s.index] && !live && !r.dryRun && (
                        <>
                          <button
                            className="btn-icon small ghost"
                            title="この手順から、同じ入力で実行し直す"
                            onClick={() => rerun(r, s.index!, false)}
                          >
                            <RotateCcw size={12} />
                          </button>
                          <button
                            className="btn-icon small ghost"
                            title="この手順から、1 つずつ止めながら実行し直す"
                            onClick={() => rerun(r, s.index!, true)}
                          >
                            <StepForward size={12} />
                          </button>
                        </>
                      )}
                    </span>
                  </div>
                ))}
                {r.result ? (
                  <div className="wf-run-result">
                    <b className="small">
                      最後に残ったファイル（{r.resultCount ?? r.result.length} 件）
                    </b>
                    <RunFiles files={r.result} count={r.resultCount} />
                  </div>
                ) : (
                  r.files.length > 0 && (
                    <div className="muted small wf-run-files">
                      対象: {r.files.map(short).join(', ')}
                    </div>
                  )
                )}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
