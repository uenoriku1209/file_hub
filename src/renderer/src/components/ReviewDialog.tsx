/**
 * 「確かめてから動かす」の画面。ワークフローが移動・名前の変更の前で止まったら、
 * どの画面にいても出す。行き先・名前を直したり、外したりしてから実行できる
 */
import { useEffect, useState } from 'react'
import { ArrowRight, Check, Clock, FolderOpen, ListChecks, Square, X } from 'lucide-react'
import type { ReviewItem, RunGate, WorkflowRun } from '../../../shared/workflow'
import { errorMessage } from '../lib/format'
import { useToast } from '../lib/toast'

const base = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p
const dirOf = (p: string): string => p.replace(/[\\/][^\\/]*$/, '')
const join = (d: string, n: string): string => `${d.replace(/[\\/]+$/, '')}\\${n}`

/** 別の画面から「確認する」を押したときに開き直す */
export const REVIEW_OPEN_EVENT = 'fh:review-open'

interface Row {
  from: string
  /** 行き先のフォルダ (名前の変更では元のフォルダ) */
  dir: string
  name: string
  on: boolean
}

export function ReviewHost(): React.JSX.Element | null {
  const [runs, setRuns] = useState<WorkflowRun[]>([])
  /** 「あとで」にした確認 */
  const [later, setLater] = useState<Set<string>>(new Set())

  useEffect(() => {
    window.api.workflows
      .runs()
      .then(setRuns)
      .catch(() => {})
    return window.api.workflows.onRuns(setRuns)
  }, [])
  useEffect(() => {
    const open = (e: Event): void => {
      const id = (e as CustomEvent<string>).detail
      setLater((s) => {
        const n = new Set(s)
        n.delete(id)
        return n
      })
    }
    window.addEventListener(REVIEW_OPEN_EVENT, open)
    return () => window.removeEventListener(REVIEW_OPEN_EVENT, open)
  }, [])

  const found =
    runs
      .flatMap((r) => (r.gates ?? []).map((g) => ({ r, g })))
      .find(({ g }) => g.kind === 'review' && g.review && !later.has(g.id)) ?? null
  if (!found) return null
  return (
    <ReviewDialog
      key={found.g.id}
      run={found.r}
      gate={found.g}
      onLater={() => setLater((s) => new Set(s).add(found.g.id))}
    />
  )
}

function ReviewDialog({
  run,
  gate,
  onLater
}: {
  run: WorkflowRun
  gate: RunGate
  onLater: () => void
}): React.JSX.Element {
  const toast = useToast()
  const plan = gate.review!
  const rename = plan.op === 'rename'
  const [rows, setRows] = useState<Row[]>(() =>
    plan.items.map((i) => ({ from: i.from, dir: dirOf(i.to), name: base(i.to), on: true }))
  )
  const [extra, setExtra] = useState<string[]>([])
  const [sending, setSending] = useState(false)
  const choices = [...new Set([...plan.choices, ...extra, ...rows.map((r) => r.dir)])]
  const onCount = rows.filter((r) => r.on).length
  const verb = plan.op === 'move' ? '移動' : plan.op === 'copy' ? 'コピー' : '名前の変更'

  const set = (i: number, p: Partial<Row>): void =>
    setRows((rs) => rs.map((r, k) => (k === i ? { ...r, ...p } : r)))

  const pickDir = async (i: number | 'all'): Promise<void> => {
    const d = await window.api.selectFolder('行き先のフォルダを選ぶ')
    if (!d) return
    setExtra((x) => (x.includes(d) ? x : [...x, d]))
    if (i === 'all') setRows((rs) => rs.map((r) => (r.on ? { ...r, dir: d } : r)))
    else set(i, { dir: d })
  }

  const decide = (d: 'ok' | 'stop'): void => {
    setSending(true)
    const edits: ReviewItem[] = rows.map((r) => ({
      from: r.from,
      to: r.on && r.name.trim() ? join(r.dir, r.name.trim()) : ''
    }))
    window.api.workflows.decide(run.id, gate.id, d, d === 'ok' ? edits : undefined).catch((e) => {
      toast('error', errorMessage(e))
      setSending(false)
    })
  }

  // Esc は「あとで」 (止めるには明示的に押してもらう)
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onLater()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onLater])

  const label = (d: string): string => {
    const b = base(d)
    return b === d ? d : `${b}  (${dirOf(d)})`
  }

  return (
    <div className="modal-backdrop">
      <div className="modal rv" role="dialog" aria-label={`${verb}の予定を確かめる`}>
        <div className="rv-head">
          <span className="qr-head-icon">
            <ListChecks size={16} />
          </span>
          <div>
            <h2>{verb}の予定を確かめる</h2>
            <span className="muted small">
              {run.name}・{gate.label}
              。行き先や名前を直したり、チェックを外して動かさないようにできます
            </span>
          </div>
        </div>

        <div className="rv-tools">
          <label className="wf-check">
            <input
              type="checkbox"
              checked={onCount === rows.length}
              ref={(el) => {
                if (el) el.indeterminate = onCount > 0 && onCount < rows.length
              }}
              onChange={(e) => setRows((rs) => rs.map((r) => ({ ...r, on: e.target.checked })))}
            />
            {onCount} / {rows.length} 件を{verb}
          </label>
          <span className="spacer" />
          {!rename && (
            <button className="btn small" onClick={() => void pickDir('all')}>
              <FolderOpen size={13} /> チェックした分をまとめて別のフォルダへ…
            </button>
          )}
        </div>

        <div className="rv-list">
          {rows.map((r, i) => (
            <div key={r.from} className={`rv-row ${r.on ? '' : 'off'}`}>
              <input
                type="checkbox"
                checked={r.on}
                onChange={(e) => set(i, { on: e.target.checked })}
                title={r.on ? '外す（動かさない）' : '戻す'}
              />
              <span className="rv-from" title={r.from}>
                {base(r.from)}
              </span>
              <ArrowRight size={13} className="rv-arrow" />
              {rename ? (
                <input
                  className="input small rv-name"
                  value={r.name}
                  disabled={!r.on}
                  onChange={(e) => set(i, { name: e.target.value })}
                />
              ) : (
                <span className="rv-to">
                  <select
                    className="select"
                    value={r.dir}
                    disabled={!r.on}
                    title={r.dir}
                    onChange={(e) =>
                      e.target.value === '__pick__'
                        ? void pickDir(i)
                        : set(i, { dir: e.target.value })
                    }
                  >
                    {choices.map((c) => (
                      <option key={c} value={c}>
                        {label(c)}
                      </option>
                    ))}
                    <option value="__pick__">ほかのフォルダを選ぶ…</option>
                  </select>
                </span>
              )}
            </div>
          ))}
        </div>

        <div className="modal-foot">
          <button className="btn" disabled={sending} onClick={() => decide('stop')}>
            <Square size={12} /> 止める
          </button>
          <span className="spacer" />
          <button
            className="btn"
            disabled={sending}
            onClick={onLater}
            title="あとで決める（待ったままにします）"
          >
            <Clock size={13} /> あとで
          </button>
          <button
            className="btn btn-primary"
            disabled={sending || (rename && rows.some((r) => r.on && !r.name.trim()))}
            onClick={() => decide('ok')}
          >
            {onCount ? <Check size={13} /> : <X size={13} />}{' '}
            {onCount ? `この内容で${verb}（${onCount} 件）` : 'どれも動かさずに続ける'}
          </button>
        </div>
      </div>
    </div>
  )
}
