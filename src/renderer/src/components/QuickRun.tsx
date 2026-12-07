/**
 * 右下の丸ボタン (またはショートカット) から、手動のワークフローを選んで実行する画面。
 * 対象は Office / Code で今開いているフォルダ (選んでいるファイルだけにもできる)。
 * 出力先・作る場所は、この実行だけ別のフォルダに選び直せる
 */
import { useEffect, useMemo, useState } from 'react'
import {
  Check,
  Eye,
  FileStack,
  FolderOpen,
  Hand,
  Play,
  RotateCcw,
  Search,
  Workflow as WorkflowIcon,
  X
} from 'lucide-react'
import type { FsEntry } from '../../../shared/types'
import {
  type WorkflowRun,
  allSteps,
  DEST_FIELD,
  STEP_INFO,
  stepSummary,
  type RunOptions,
  type Step,
  type Workflow,
  type WorkflowState
} from '../../../shared/workflow'
import { STEP_ICON } from '../lib/stepIcons'
import { errorMessage } from '../lib/format'
import { useToast } from '../lib/toast'
import { store } from '../lib/store'
import { AskFields, initialAsks, isAsked, missingAsk, saveAsks, type AskValues } from './AskFields'

type Target = 'dir' | 'selection' | 'own' | 'pick'

const short = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p

interface Props {
  /** Office / Code で開いているフォルダ ('' ならホーム) */
  dir: string
  /** 選んでいるファイル */
  selection: FsEntry[]
  onClose: () => void
  /** 実行が終わったら、ファイル一覧を読み直す */
  /** 終わったとき (結果を見せる・一覧を読み直す) */
  onFinished?: (run: WorkflowRun) => void
}

export function QuickRun({ dir, selection, onClose, onFinished }: Props): React.JSX.Element {
  const toast = useToast()
  const [state, setState] = useState<WorkflowState | null>(null)
  const [query, setQuery] = useState('')
  const [selId, setSelId] = useState<string | null>(() => store.get('quickrun.last'))
  const [target, setTarget] = useState<Target>(dir ? 'dir' : 'own')
  const [picked, setPicked] = useState('')
  const [values, setValues] = useState<Record<string, string>>({})
  const [dests, setDests] = useState<Record<string, string>>({})
  /** 実行時に決める項目 (null ならまだ触っていない: 前回の値を使う) */
  const [asks, setAsks] = useState<AskValues | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    window.api.workflows
      .state()
      .then(setState)
      .catch(() => {})
    return window.api.workflows.onState(setState)
  }, [])

  // Esc で閉じる
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  const manual = useMemo(
    () => (state?.workflows ?? []).filter((w) => w.trigger.type === 'manual'),
    [state]
  )
  const shown = manual.filter((w) => w.name.toLowerCase().includes(query.trim().toLowerCase()))
  const w = manual.find((x) => x.id === selId) ?? shown[0] ?? null
  const files = selection.filter((s) => !s.isDir)

  const ownId = w && 'folderId' in w.trigger ? w.trigger.folderId : undefined
  const ownFolder = ownId ? state?.folders.find((f) => f.id === ownId)?.path : undefined
  const folder =
    target === 'dir' || target === 'selection'
      ? dir
      : target === 'pick'
        ? picked
        : (ownFolder ?? '')

  const choose = (x: Workflow): void => {
    setSelId(x.id)
    store.set('quickrun.last', x.id)
    setValues({})
    setDests({})
    setAsks(null)
  }

  // 入力項目 (フォルダの項目は、空なら対象のフォルダを入れておく)
  const inputs = w?.trigger.type === 'manual' ? (w.trigger.inputs ?? []) : []
  const valueOf = (key: string, kind: string, def: string): string =>
    values[key] ?? (def || (kind === 'folder' ? folder : ''))
  const missing = inputs.filter((i) => !valueOf(i.key, i.kind, i.default).trim())

  // 出力先を持つ手順
  const askVals = asks ?? initialAsks(w)
  const askMissing = missingAsk(w, askVals)
  // 実行時に決める項目になっている出力先は、ここには出さない
  const destSteps = w
    ? allSteps(w.steps).filter(
        (s): s is Step =>
          s.type !== 'parallel' && !!DEST_FIELD[s.type] && !isAsked(s, DEST_FIELD[s.type]!.key)
      )
    : []
  const destOf = (s: Step): string =>
    dests[s.id] ?? String((s as unknown as Record<string, unknown>)[DEST_FIELD[s.type]!.key] ?? '')
  const needDest = destSteps.filter(
    (s) => (s.type === 'move' || s.type === 'copy' || s.type === 'recipe') && !destOf(s).trim()
  )

  const noFolder = target !== 'own' && !folder
  const canRun = !!w && !busy && !missing.length && !needDest.length && !noFolder && !askMissing

  const run = async (o: Pick<RunOptions, 'dry' | 'stepMode'> = {}): Promise<void> => {
    if (!w || !canRun) return
    setBusy(true)
    const opts: RunOptions = {
      ...o,
      inputs: Object.fromEntries(inputs.map((i) => [i.key, valueOf(i.key, i.kind, i.default)])),
      dests: Object.keys(dests).length ? dests : undefined,
      fields: Object.keys(askVals).length ? askVals : undefined
    }
    if (Object.keys(askVals).length) saveAsks(w, askVals)
    if (target === 'selection') opts.files = files.map((f) => f.path)
    if (target !== 'own') opts.folder = folder
    try {
      const r = await window.api.workflows.run(w.id, opts)
      toast(
        r.status === 'error' ? 'error' : 'info',
        `${o.dry ? '試しに実行' : o.stepMode ? 'ステップ実行' : '実行'}を始めました: ${w.name}`
      )
      // 終わったらファイル一覧を読み直す
      if (onFinished) {
        const off = window.api.workflows.onRuns((list) => {
          const now = list.find((x) => x.id === r.id)
          if (now && now.status !== 'running' && now.status !== 'waiting') {
            off()
            onFinished(now)
          }
        })
        window.setTimeout(off, 10 * 60_000)
      }
      onClose()
    } catch (e) {
      toast('error', errorMessage(e))
      setBusy(false)
    }
  }

  const pickFolder = async (): Promise<void> => {
    const d = await window.api.selectFolder('対象のフォルダを選ぶ')
    if (d) {
      setPicked(d)
      setTarget('pick')
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal qr" role="dialog" aria-label="ワークフローを実行">
        <div className="qr-head">
          <span className="qr-head-icon">
            <WorkflowIcon size={16} />
          </span>
          <div>
            <h2>ワークフローを実行</h2>
            <span className="muted small">
              「手動のみ」のワークフローを、今のフォルダで実行します
            </span>
          </div>
          <span className="spacer" />
          <button className="btn-icon small" title="閉じる (Esc)" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        {!state ? (
          <div className="qr-empty muted small">読み込み中…</div>
        ) : !manual.length ? (
          <div className="qr-empty">
            <Hand size={22} />
            <b>手動のワークフローがありません</b>
            <span className="muted small">
              フロー画面でワークフローを作り、きっかけを「手動のみ」にすると、ここから実行できます。
            </span>
          </div>
        ) : (
          <div className="qr-body">
            {/* 左: ワークフローの一覧 */}
            <aside className="qr-list">
              {manual.length > 5 && (
                <div className="qr-search">
                  <Search size={12} />
                  <input
                    value={query}
                    placeholder="名前で探す"
                    autoFocus
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </div>
              )}
              <div className="qr-items">
                {shown.map((x) => (
                  <button
                    key={x.id}
                    className={`qr-item ${x.id === w?.id ? 'on' : ''}`}
                    onClick={() => choose(x)}
                  >
                    <b>{x.name}</b>
                    <span>
                      {x.steps.length} 手順
                      {x.trigger.type === 'manual' && x.trigger.inputs?.length
                        ? `・入力 ${x.trigger.inputs.length}`
                        : ''}
                    </span>
                  </button>
                ))}
                {!shown.length && <div className="muted small qr-none">見つかりません</div>}
              </div>
            </aside>

            {/* 右: 実行の設定 */}
            {w && (
              <div className="qr-detail">
                <div className="qr-flow">
                  {w.steps.map((s, i) => {
                    const Icon = s.type === 'parallel' ? STEP_ICON.parallel : STEP_ICON[s.type]
                    return (
                      <span
                        key={s.id}
                        className="qr-flow-step"
                        title={stepSummary(s, state.recipes)}
                      >
                        {i > 0 && <span className="qr-arrow">→</span>}
                        <Icon size={12} /> {STEP_INFO[s.type].label}
                      </span>
                    )
                  })}
                </div>

                <section className="qr-sec">
                  <h4>対象</h4>
                  <div className="qr-targets">
                    <label
                      className={`qr-target ${target === 'dir' ? 'on' : ''} ${dir ? '' : 'off'}`}
                    >
                      <input
                        type="radio"
                        checked={target === 'dir'}
                        disabled={!dir}
                        onChange={() => setTarget('dir')}
                      />
                      <FolderOpen size={14} />
                      <span>
                        <b>開いているフォルダ</b>
                        <small title={dir}>{dir || 'フォルダを開いていません'}</small>
                      </span>
                    </label>
                    {files.length > 0 && (
                      <label className={`qr-target ${target === 'selection' ? 'on' : ''}`}>
                        <input
                          type="radio"
                          checked={target === 'selection'}
                          onChange={() => setTarget('selection')}
                        />
                        <FileStack size={14} />
                        <span>
                          <b>選んでいるファイルだけ（{files.length} 件）</b>
                          <small>
                            {files
                              .slice(0, 3)
                              .map((f) => f.name)
                              .join(', ')}
                            {files.length > 3 ? ' …' : ''}
                          </small>
                        </span>
                      </label>
                    )}
                    {ownFolder && (
                      <label className={`qr-target ${target === 'own' ? 'on' : ''}`}>
                        <input
                          type="radio"
                          checked={target === 'own'}
                          onChange={() => setTarget('own')}
                        />
                        <WorkflowIcon size={14} />
                        <span>
                          <b>ワークフローに設定したフォルダ</b>
                          <small title={ownFolder}>{ownFolder}</small>
                        </span>
                      </label>
                    )}
                    <label className={`qr-target ${target === 'pick' ? 'on' : ''}`}>
                      <input
                        type="radio"
                        checked={target === 'pick'}
                        onChange={() => (picked ? setTarget('pick') : void pickFolder())}
                      />
                      <FolderOpen size={14} />
                      <span>
                        <b>ほかのフォルダ</b>
                        <small title={picked}>{picked || 'まだ選んでいません'}</small>
                      </span>
                      <button
                        className="btn small"
                        onClick={(e) => {
                          e.preventDefault()
                          void pickFolder()
                        }}
                      >
                        選ぶ…
                      </button>
                    </label>
                    {!ownFolder && target === 'own' && (
                      <p className="muted small">
                        フォルダを使わずに実行します（コマンドやレシピなど、ファイルを使わない手順向け）。
                      </p>
                    )}
                  </div>
                </section>

                {Object.keys(askVals).length > 0 && (
                  <section className="qr-sec qr-ask">
                    <h4>この実行で決めること</h4>
                    <AskFields
                      w={w}
                      values={askVals}
                      onChange={setAsks}
                      onEnter={() => void run()}
                    />
                  </section>
                )}

                {inputs.length > 0 && (
                  <section className="qr-sec">
                    <h4>実行するときの入力</h4>
                    {inputs.map((i) => (
                      <div key={i.key} className="qr-field">
                        <label>{i.label || i.key}</label>
                        <div className="wf-path">
                          <input
                            className="input small"
                            value={valueOf(i.key, i.kind, i.default)}
                            onChange={(e) => setValues({ ...values, [i.key]: e.target.value })}
                            onKeyDown={(e) => e.key === 'Enter' && void run()}
                          />
                          {i.kind === 'folder' && (
                            <button
                              className="btn small"
                              onClick={async () => {
                                const d = await window.api.selectFolder(i.label)
                                if (d) setValues({ ...values, [i.key]: d })
                              }}
                            >
                              選ぶ…
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </section>
                )}

                {destSteps.length > 0 && (
                  <section className="qr-sec">
                    <h4>
                      出力先<span className="muted small">（この実行だけ変えられます）</span>
                    </h4>
                    {destSteps.map((s) => {
                      const f = DEST_FIELD[s.type]!
                      const Icon = STEP_ICON[s.type]
                      const v = destOf(s)
                      const changed = s.id in dests
                      const bad = needDest.includes(s)
                      return (
                        <div key={s.id} className={`qr-dest ${bad ? 'bad' : ''}`}>
                          <Icon size={13} />
                          <span className="qr-dest-label">{f.label}</span>
                          <span className={`qr-dest-path ${changed ? 'changed' : ''}`} title={v}>
                            {v || f.empty}
                          </span>
                          {changed && (
                            <button
                              className="btn-icon small ghost"
                              title="設定どおりに戻す"
                              onClick={() => {
                                const next = { ...dests }
                                delete next[s.id]
                                setDests(next)
                              }}
                            >
                              <RotateCcw size={12} />
                            </button>
                          )}
                          <button
                            className="btn small"
                            onClick={async () => {
                              const d = await window.api.selectFolder(f.label)
                              if (d) setDests({ ...dests, [s.id]: d })
                            }}
                          >
                            選ぶ…
                          </button>
                        </div>
                      )
                    })}
                    <p className="muted small">
                      相対パス（例: assets）は、対象のフォルダの中として扱います。
                    </p>
                  </section>
                )}
              </div>
            )}
          </div>
        )}

        <div className="modal-foot qr-foot">
          <span className="muted small qr-why">
            {noFolder
              ? '対象のフォルダを選んでください'
              : askMissing
                ? `「${askMissing}」を決めてください`
                : missing.length
                  ? `「${missing[0].label || missing[0].key}」を入力してください`
                  : needDest.length
                    ? `${DEST_FIELD[needDest[0].type]!.label}を選んでください`
                    : w
                      ? `対象: ${target === 'selection' ? `選んだ ${files.length} 件` : folder ? short(folder) : 'なし'}`
                      : ''}
          </span>
          <span className="spacer" />
          <button
            className="btn"
            disabled={!canRun}
            onClick={() => void run({ dry: true })}
            title="何も変えずに、何が起きるかだけ確かめる"
          >
            <Eye size={13} /> 試しに実行
          </button>
          <button className="btn btn-primary" disabled={!canRun} onClick={() => void run()}>
            {busy ? <Check size={13} /> : <Play size={13} />} 実行
          </button>
        </div>
      </div>
    </div>
  )
}
