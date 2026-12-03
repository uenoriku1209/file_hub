/**
 * ワークフローの編集画面。キャンバスの上に、きっかけ → 手順を上から順に並べる (線は直線で固定)。
 * 左の部品をクリック・ドラッグで追加し、右で選んだ部品の設定を変える
 */
import { useMemo, useState } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Bell,
  CalendarClock,
  Check,
  CircleAlert,
  Clock,
  Copy,
  Download,
  Eye,
  FileArchive,
  FileText,
  Filter,
  FolderInput,
  FolderPlus,
  FolderSync,
  GitCommitHorizontal,
  Hand,
  Pencil,
  Play,
  Plus,
  Power,
  Save,
  SquareTerminal,
  Trash2,
  Upload,
  X,
  Zap
} from 'lucide-react'
import {
  COND_FIELDS,
  FILE_KINDS,
  STEP_GROUPS,
  STEP_INFO,
  TRIGGER_INFO,
  condSummary,
  isGroup,
  stepSummary,
  type CondGroup,
  type CondRule,
  type FileEvent,
  type Step,
  type StepType,
  type Trigger,
  type TriggerType,
  type WatchFolder,
  type Workflow,
  type WorkflowRun,
  type WorkflowState
} from '../../../shared/workflow'
import { newStep, newTrigger, permsOf, problemsOf, RUN_LABEL, timeAgo } from '../lib/workflows'
import { errorMessage } from '../lib/format'
import { useToast } from '../lib/toast'

const STEP_ICON: Record<StepType, typeof Zap> = {
  filter: Filter,
  wait: Clock,
  move: FolderInput,
  copy: Copy,
  rename: Pencil,
  zip: FileArchive,
  pdf: FileText,
  trash: Trash2,
  gitCommit: GitCommitHorizontal,
  gitPush: Upload,
  gitPull: Download,
  command: SquareTerminal,
  notify: Bell
}
const TRIGGER_ICON: Record<TriggerType, typeof Zap> = {
  file: FolderSync,
  schedule: CalendarClock,
  manual: Hand,
  appStart: Power
}

const EVENTS: { id: FileEvent; label: string }[] = [
  { id: 'add', label: '追加' },
  { id: 'change', label: '変更' },
  { id: 'remove', label: '削除' }
]

function triggerSummary(t: Trigger, folders: WatchFolder[]): string {
  const folder = 'folderId' in t ? folders.find((f) => f.id === t.folderId)?.path : undefined
  const fname = folder ? folder.split(/[\\/]/).filter(Boolean).pop() : undefined
  switch (t.type) {
    case 'file': {
      const ev = t.events.map((e) => EVENTS.find((x) => x.id === e)?.label).join('・')
      const kinds = t.kinds.map((k) => FILE_KINDS.find((x) => x.id === k)?.label ?? k).join('・')
      return `${fname ?? '(フォルダ未選択)'} の${kinds || 'ファイル'}が${ev || '?'}${t.pattern ? `（${t.pattern}）` : ''}`
    }
    case 'schedule':
      return (
        (t.mode === 'daily' ? `毎日 ${t.time}` : `${t.minutes} 分ごと`) +
        (fname ? `・${fname}` : '')
      )
    case 'manual':
      return fname ? `${fname} のファイルで` : 'ボタンで実行'
    case 'appStart':
      return fname ? `${fname} のファイルで` : '起動したとき'
  }
}

/* ---------------- 小さな部品 ---------------- */

export function Switch({
  on,
  onChange,
  disabled,
  title
}: {
  on: boolean
  onChange: (v: boolean) => void
  disabled?: boolean
  title?: string
}): React.JSX.Element {
  return (
    <button
      className={`wf-switch ${on ? 'on' : ''}`}
      role="switch"
      aria-checked={on}
      disabled={disabled}
      title={title}
      onClick={(e) => {
        e.stopPropagation()
        onChange(!on)
      }}
    />
  )
}

function Field({
  label,
  hint,
  children
}: {
  label: string
  hint?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="wf-field">
      <label>{label}</label>
      {children}
      {hint && <div className="muted small">{hint}</div>}
    </div>
  )
}

function FolderInputBox({
  value,
  onChange,
  placeholder
}: {
  value: string
  onChange: (v: string) => void
  placeholder?: string
}): React.JSX.Element {
  return (
    <div className="wf-path">
      <input
        className="input small"
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
      <button
        className="btn small"
        onClick={async () => {
          const d = await window.api.selectFolder('フォルダを選ぶ')
          if (d) onChange(d)
        }}
      >
        選ぶ…
      </button>
    </div>
  )
}

const VARS_HINT = '{{date}} {{time}} {{names}} {{count}} {{name}} {{folder}} が使えます'

/* ---------------- 条件 ---------------- */

function RuleRow({
  r,
  onChange,
  onRemove
}: {
  r: CondRule
  onChange: (r: CondRule) => void
  onRemove: () => void
}): React.JSX.Element {
  const f = COND_FIELDS.find((x) => x.id === r.field) ?? COND_FIELDS[0]
  const kinds = r.value.split(',').filter(Boolean)
  return (
    <div className="wf-rule">
      <select
        className="select"
        value={r.field}
        onChange={(e) => {
          const nf = COND_FIELDS.find((x) => x.id === e.target.value)!
          onChange({
            field: nf.id,
            op: nf.ops[0].id,
            value: nf.id === 'kind' ? 'image' : nf.id === 'newer' ? 'pdf' : ''
          })
        }}
      >
        {COND_FIELDS.map((x) => (
          <option key={x.id} value={x.id}>
            {x.label}
          </option>
        ))}
      </select>
      {r.field === 'kind' ? (
        <div className="wf-chips">
          {FILE_KINDS.map((k) => (
            <button
              key={k.id}
              className={`chip-toggle ${kinds.includes(k.id) ? 'on' : ''}`}
              onClick={() =>
                onChange({
                  ...r,
                  value: (kinds.includes(k.id)
                    ? kinds.filter((x) => x !== k.id)
                    : [...kinds, k.id]
                  ).join(',')
                })
              }
            >
              {k.label}
            </button>
          ))}
        </div>
      ) : r.field === 'closed' ? (
        <span className="muted small">Office などで開いていない</span>
      ) : (
        <input
          className="input small"
          value={r.value}
          placeholder={f.hint}
          onChange={(e) => onChange({ ...r, value: e.target.value })}
        />
      )}
      {r.field === 'newer' && <span className="muted small">の出力より新しい（無ければ OK）</span>}
      {f.ops.length > 1 || f.ops[0].label ? (
        <select
          className="select"
          value={r.op}
          onChange={(e) => onChange({ ...r, op: e.target.value })}
        >
          {f.ops.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label || '—'}
            </option>
          ))}
        </select>
      ) : null}
      <button className="btn-icon small ghost" title="この条件を消す" onClick={onRemove}>
        <X size={13} />
      </button>
    </div>
  )
}

function GroupEditor({
  g,
  depth,
  onChange,
  onRemove
}: {
  g: CondGroup
  depth: number
  onChange: (g: CondGroup) => void
  onRemove?: () => void
}): React.JSX.Element {
  const set = (i: number, r: CondRule | CondGroup): void =>
    onChange({ ...g, rules: g.rules.map((x, j) => (j === i ? r : x)) })
  const del = (i: number): void => onChange({ ...g, rules: g.rules.filter((_, j) => j !== i) })
  return (
    <div className={`wf-group depth-${depth}`}>
      <div className="wf-group-head">
        <div className="seg">
          <button
            className={g.mode === 'all' ? 'on' : ''}
            onClick={() => onChange({ ...g, mode: 'all' })}
          >
            すべて満たす
          </button>
          <button
            className={g.mode === 'any' ? 'on' : ''}
            onClick={() => onChange({ ...g, mode: 'any' })}
          >
            どれか 1 つ
          </button>
        </div>
        <span className="spacer" />
        {onRemove && (
          <button className="btn-icon small ghost" title="このグループを消す" onClick={onRemove}>
            <X size={13} />
          </button>
        )}
      </div>
      {g.rules.map((r, i) =>
        isGroup(r) ? (
          <GroupEditor
            key={i}
            g={r}
            depth={depth + 1}
            onChange={(x) => set(i, x)}
            onRemove={() => del(i)}
          />
        ) : (
          <RuleRow key={i} r={r} onChange={(x) => set(i, x)} onRemove={() => del(i)} />
        )
      )}
      <div className="wf-group-add">
        <button
          className="btn small"
          onClick={() =>
            onChange({ ...g, rules: [...g.rules, { field: 'name', op: 'contains', value: '' }] })
          }
        >
          <Plus size={12} /> 条件
        </button>
        {depth === 0 && (
          <button
            className="btn small"
            onClick={() =>
              onChange({
                ...g,
                rules: [
                  ...g.rules,
                  {
                    mode: g.mode === 'all' ? 'any' : 'all',
                    rules: [{ field: 'name', op: 'ends', value: '' }]
                  }
                ]
              })
            }
          >
            <Plus size={12} /> グループ（{g.mode === 'all' ? 'どれか 1 つ' : 'すべて'}）
          </button>
        )}
      </div>
    </div>
  )
}

/* ---------------- 右の設定欄 ---------------- */

function TriggerProps({
  t,
  onChange,
  folders,
  onAddFolder
}: {
  t: Trigger
  onChange: (t: Trigger) => void
  folders: WatchFolder[]
  onAddFolder: () => Promise<string | null>
}): React.JSX.Element {
  const folderSelect = (value: string | undefined, optional: boolean): React.JSX.Element => (
    <div className="wf-path">
      <select
        className="select"
        value={value ?? ''}
        onChange={(e) => onChange({ ...t, folderId: e.target.value } as Trigger)}
      >
        <option value="">{optional ? '使わない' : '選んでください'}</option>
        {folders.map((f) => (
          <option key={f.id} value={f.id}>
            {f.path}
          </option>
        ))}
      </select>
      <button
        className="btn small"
        title="監視フォルダを追加して選ぶ"
        onClick={async () => {
          const id = await onAddFolder()
          if (id) onChange({ ...t, folderId: id } as Trigger)
        }}
      >
        <FolderPlus size={13} /> 追加
      </button>
    </div>
  )
  return (
    <>
      <Field label="きっかけの種類">
        <div className="seg wrap">
          {(Object.keys(TRIGGER_INFO) as TriggerType[]).map((k) => (
            <button
              key={k}
              className={t.type === k ? 'on' : ''}
              onClick={() =>
                t.type !== k && onChange(newTrigger(k, 'folderId' in t ? (t.folderId ?? '') : ''))
              }
            >
              {TRIGGER_INFO[k].label}
            </button>
          ))}
        </div>
      </Field>
      {t.type === 'file' && (
        <>
          <Field label="監視フォルダ" hint="登録したフォルダの中だけを見ます">
            {folderSelect(t.folderId, false)}
          </Field>
          <Field label="変化の種類">
            <div className="wf-chips">
              {EVENTS.map((e) => (
                <button
                  key={e.id}
                  className={`chip-toggle ${t.events.includes(e.id) ? 'on' : ''}`}
                  onClick={() =>
                    onChange({
                      ...t,
                      events: t.events.includes(e.id)
                        ? t.events.filter((x) => x !== e.id)
                        : [...t.events, e.id]
                    })
                  }
                >
                  {e.label}
                </button>
              ))}
            </div>
          </Field>
          <Field label="ファイルの種類" hint="何も選ばなければ、すべての種類">
            <div className="wf-chips">
              {FILE_KINDS.map((k) => (
                <button
                  key={k.id}
                  className={`chip-toggle ${t.kinds.includes(k.id) ? 'on' : ''}`}
                  title={k.exts.join(', ')}
                  onClick={() =>
                    onChange({
                      ...t,
                      kinds: t.kinds.includes(k.id)
                        ? t.kinds.filter((x) => x !== k.id)
                        : [...t.kinds, k.id]
                    })
                  }
                >
                  {k.label}
                </button>
              ))}
            </div>
          </Field>
          <Field label="名前・パスで絞り込み" hint="例: *.png, *_提出.docx, output/**（, 区切り）">
            <input
              className="input small"
              value={t.pattern}
              onChange={(e) => onChange({ ...t, pattern: e.target.value })}
            />
          </Field>
          <label className="wf-check">
            <input
              type="checkbox"
              checked={t.subfolders}
              onChange={(e) => onChange({ ...t, subfolders: e.target.checked })}
            />
            サブフォルダの中も見る
          </label>
          <label className="wf-check">
            <input
              type="checkbox"
              checked={t.whenClosed}
              onChange={(e) => onChange({ ...t, whenClosed: e.target.checked })}
            />
            Office などで開いている間は待つ（閉じてから実行）
          </label>
          <Field
            label="まとめて待つ（秒）"
            hint="変化が止まってからこの秒数待ち、まとめて 1 回だけ実行します"
          >
            <input
              className="input small num"
              type="number"
              min={1}
              max={3600}
              value={t.quietSec}
              onChange={(e) =>
                onChange({ ...t, quietSec: Math.max(1, Number(e.target.value) || 1) })
              }
            />
          </Field>
        </>
      )}
      {t.type === 'schedule' && (
        <>
          <Field label="いつ">
            <div className="seg">
              <button
                className={t.mode === 'daily' ? 'on' : ''}
                onClick={() => onChange({ ...t, mode: 'daily' })}
              >
                毎日
              </button>
              <button
                className={t.mode === 'interval' ? 'on' : ''}
                onClick={() => onChange({ ...t, mode: 'interval' })}
              >
                一定の間隔
              </button>
            </div>
          </Field>
          {t.mode === 'daily' ? (
            <Field label="時刻" hint="アプリを開いているときだけ動きます">
              <input
                className="input small num"
                type="time"
                value={t.time}
                onChange={(e) => onChange({ ...t, time: e.target.value })}
              />
            </Field>
          ) : (
            <Field label="間隔（分）">
              <input
                className="input small num"
                type="number"
                min={1}
                value={t.minutes}
                onChange={(e) =>
                  onChange({ ...t, minutes: Math.max(1, Number(e.target.value) || 1) })
                }
              />
            </Field>
          )}
        </>
      )}
      {t.type !== 'file' && (
        <Field
          label="対象のフォルダ（任意）"
          hint="選ぶと、そのフォルダ直下のファイルを手順に渡します"
        >
          {folderSelect(t.folderId, true)}
        </Field>
      )}
    </>
  )
}

function StepProps({ s, onChange }: { s: Step; onChange: (s: Step) => void }): React.JSX.Element {
  switch (s.type) {
    case 'filter':
      return (
        <>
          <p className="muted small">
            当てはまるファイルだけ次へ進みます。1
            つも残らなければ、ここで止まります（履歴に理由が残ります）。
          </p>
          <GroupEditor g={s.cond} depth={0} onChange={(cond) => onChange({ ...s, cond })} />
        </>
      )
    case 'wait':
      return (
        <Field label="待つ秒数">
          <input
            className="input small num"
            type="number"
            min={0}
            max={3600}
            value={s.sec}
            onChange={(e) => onChange({ ...s, sec: Math.max(0, Number(e.target.value) || 0) })}
          />
        </Field>
      )
    case 'move':
    case 'copy':
      return (
        <>
          <Field
            label={`${STEP_INFO[s.type].label}先のフォルダ`}
            hint="相対パスなら監視フォルダから"
          >
            <FolderInputBox value={s.dest} onChange={(dest) => onChange({ ...s, dest })} />
          </Field>
          <Field label="その中のフォルダ（任意）" hint={`例: {{date}}（無ければ作ります）`}>
            <input
              className="input small"
              value={s.subfolder}
              onChange={(e) => onChange({ ...s, subfolder: e.target.value })}
            />
          </Field>
        </>
      )
    case 'rename':
      return (
        <Field
          label="新しい名前"
          hint="{{name}} 元の名前 / {{ext}} 拡張子 / {{date}} / {{time}} / {{n}} 番号 / {{parent}} フォルダ名"
        >
          <input
            className="input small"
            value={s.pattern}
            onChange={(e) => onChange({ ...s, pattern: e.target.value })}
          />
        </Field>
      )
    case 'zip':
      return (
        <Field
          label="zip を置くフォルダ（任意）"
          hint="空欄なら元のフォルダ。相対パスなら監視フォルダから"
        >
          <FolderInputBox value={s.dest} onChange={(dest) => onChange({ ...s, dest })} />
        </Field>
      )
    case 'pdf':
      return (
        <>
          <Field label="PDF を置くフォルダ（任意）" hint="空欄なら元のファイルと同じフォルダ">
            <FolderInputBox value={s.dest} onChange={(dest) => onChange({ ...s, dest })} />
          </Field>
          <label className="wf-check">
            <input
              type="checkbox"
              checked={s.skipIfNewer}
              onChange={(e) => onChange({ ...s, skipIfNewer: e.target.checked })}
            />
            PDF の方が新しければ飛ばす
          </label>
          <p className="muted small">
            Word・Excel・PowerPoint は Microsoft Office か LibreOffice
            が必要です。画像はそのまま変換できます。
          </p>
        </>
      )
    case 'trash':
      return <p className="muted small">対象のファイルをごみ箱へ移します（ごみ箱から戻せます）。</p>
    case 'gitCommit':
      return (
        <>
          <Field label="リポジトリ" hint="空欄なら、ファイルのあるリポジトリを自動で探します">
            <FolderInputBox
              value={s.repo}
              onChange={(repo) => onChange({ ...s, repo })}
              placeholder="自動"
            />
          </Field>
          <Field label="メッセージ" hint={VARS_HINT}>
            <input
              className="input small"
              value={s.message}
              onChange={(e) => onChange({ ...s, message: e.target.value })}
            />
          </Field>
          <Field label="記録するもの">
            <div className="seg">
              <button
                className={s.scope === 'files' ? 'on' : ''}
                onClick={() => onChange({ ...s, scope: 'files' })}
              >
                このワークフローで扱ったファイル
              </button>
              <button
                className={s.scope === 'all' ? 'on' : ''}
                onClick={() => onChange({ ...s, scope: 'all' })}
              >
                すべての変更
              </button>
            </div>
          </Field>
        </>
      )
    case 'gitPush':
    case 'gitPull':
      return (
        <Field label="リポジトリ" hint="空欄なら、ファイルのあるリポジトリを自動で探します">
          <FolderInputBox
            value={s.repo}
            onChange={(repo) => onChange({ ...s, repo })}
            placeholder="自動"
          />
        </Field>
      )
    case 'command':
      return (
        <>
          <Field
            label="コマンド"
            hint="{{files.quoted}} で対象ファイルを並べられます。環境変数 FILEHUB_FILES にも入ります"
          >
            <textarea
              className="input small wf-code"
              rows={3}
              value={s.command}
              onChange={(e) => onChange({ ...s, command: e.target.value })}
            />
          </Field>
          <Field label="実行するフォルダ（任意）" hint="空欄なら監視フォルダ">
            <FolderInputBox value={s.cwd} onChange={(cwd) => onChange({ ...s, cwd })} />
          </Field>
        </>
      )
    case 'notify':
      return (
        <>
          <Field label="タイトル">
            <input
              className="input small"
              value={s.title}
              onChange={(e) => onChange({ ...s, title: e.target.value })}
            />
          </Field>
          <Field label="本文" hint={VARS_HINT}>
            <input
              className="input small"
              value={s.body}
              onChange={(e) => onChange({ ...s, body: e.target.value })}
            />
          </Field>
        </>
      )
  }
}

/* ---------------- キャンバス ---------------- */

const DRAG_TYPE = 'application/x-filehub-step'

function Slot({
  index,
  onDropStep,
  onAdd
}: {
  index: number
  onDropStep: (index: number, data: string) => void
  onAdd: (index: number) => void
}): React.JSX.Element {
  const [over, setOver] = useState(false)
  return (
    <div
      className={`wf-slot ${over ? 'over' : ''}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(DRAG_TYPE)) return
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false)
        const d = e.dataTransfer.getData(DRAG_TYPE)
        if (d) onDropStep(index, d)
      }}
    >
      <span className="wf-line" />
      <button
        className="wf-plus"
        title="ここに手順を追加（左の部品を選ぶか、ここへドラッグ）"
        onClick={() => onAdd(index)}
      >
        <Plus size={12} />
      </button>
      <span className="wf-line" />
    </div>
  )
}

interface Props {
  initial: Workflow
  state: WorkflowState | null
  runs: WorkflowRun[]
  onBack: () => void
  onSaved: (w: Workflow) => void
}

export function WorkflowEditor({
  initial,
  state,
  runs,
  onBack,
  onSaved
}: Props): React.JSX.Element {
  const toast = useToast()
  const [w, setW] = useState<Workflow>(initial)
  const [dirty, setDirty] = useState(false)
  /** 'trigger' か手順の id */
  const [sel, setSel] = useState<string>('trigger')
  /** 次に追加する位置 (null なら選んだ手順の後) */
  const [insertAt, setInsertAt] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const folders = state?.folders ?? []
  const problems = useMemo(() => problemsOf(w, state), [w, state])
  const saved = state?.workflows.find((x) => x.id === w.id)
  const myRuns = runs.filter((r) => r.workflowId === w.id)
  const last = myRuns[0]

  const update = (next: Workflow): void => {
    setW(next)
    setDirty(true)
  }
  const setStep = (s: Step): void =>
    update({ ...w, steps: w.steps.map((x) => (x.id === s.id ? s : x)) })

  const selIndex = w.steps.findIndex((s) => s.id === sel)
  const insertStep = (type: StepType, at?: number): void => {
    const i = at ?? insertAt ?? (selIndex >= 0 ? selIndex + 1 : w.steps.length)
    const s = newStep(type)
    const steps = [...w.steps]
    steps.splice(Math.max(0, Math.min(steps.length, i)), 0, s)
    update({ ...w, steps })
    setSel(s.id)
    setInsertAt(null)
  }
  const moveStep = (id: string, to: number): void => {
    const from = w.steps.findIndex((s) => s.id === id)
    if (from < 0) return
    const steps = [...w.steps]
    const [s] = steps.splice(from, 1)
    steps.splice(Math.max(0, Math.min(steps.length, to > from ? to - 1 : to)), 0, s)
    update({ ...w, steps })
  }
  const removeStep = (id: string): void => {
    const i = w.steps.findIndex((s) => s.id === id)
    update({ ...w, steps: w.steps.filter((s) => s.id !== id) })
    setSel(w.steps[i - 1]?.id ?? 'trigger')
  }
  const onDropStep = (index: number, data: string): void => {
    if (data.startsWith('new:')) insertStep(data.slice(4) as StepType, index)
    else if (data.startsWith('move:')) moveStep(data.slice(5), index)
  }

  const addFolder = async (): Promise<string | null> => {
    const d = await window.api.selectFolder('監視するフォルダを選ぶ')
    if (!d || !state) return null
    const exist = state.folders.find((f) => f.path.toLowerCase() === d.toLowerCase())
    if (exist) return exist.id
    const id = Math.random().toString(36).slice(2, 10)
    await window.api.workflows.saveFolders([...state.folders, { id, path: d, catchUp: false }])
    return id
  }

  const save = async (enable?: boolean): Promise<Workflow | null> => {
    const next = { ...w, enabled: enable ?? w.enabled }
    if (next.enabled && problems.size) {
      toast('error', `オンにする前に: ${[...problems.values()][0]}`)
      return null
    }
    try {
      await window.api.workflows.save(next)
      setW(next)
      setDirty(false)
      onSaved(next)
      return next
    } catch (e) {
      toast('error', errorMessage(e))
      return null
    }
  }

  const run = async (dry: boolean): Promise<void> => {
    if (dirty || !saved) {
      const ok = await save()
      if (!ok) return
    }
    setBusy(true)
    try {
      const r = await window.api.workflows.run(w.id, dry)
      if (r.status === 'error')
        toast('error', `${dry ? '試しに実行' : '実行'}: ${r.steps.at(-1)?.message ?? '失敗'}`)
      else
        toast(
          'success',
          `${dry ? '試しに実行しました（ファイルは変えていません）' : '実行しました'}: ${RUN_LABEL[r.status]}`
        )
    } catch (e) {
      toast('error', errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  // 前回の実行で、それぞれの手順がどうだったか (きっかけの記録を除いて手順と順に対応)
  const stepStatus = (i: number): WorkflowRun['steps'][number] | undefined =>
    last && last.steps[0]?.label === 'きっかけ' ? last.steps[i + 1] : undefined

  const selected = w.steps.find((s) => s.id === sel)
  const TIcon = TRIGGER_ICON[w.trigger.type]
  const perms = permsOf(w)

  return (
    <div className="wf-editor">
      <div className="tabbar app-drag">
        <button
          className="btn-icon"
          title="一覧へ戻る"
          onClick={() => {
            if (dirty && !confirm('保存していない変更があります。破棄して戻りますか？')) return
            onBack()
          }}
        >
          <ArrowLeft size={16} />
        </button>
        <input
          className="input small wf-name"
          value={w.name}
          onChange={(e) => update({ ...w, name: e.target.value })}
          aria-label="ワークフローの名前"
        />
        <Switch
          on={w.enabled}
          title={w.enabled ? 'オン（保存すると反映）' : 'オフ'}
          onChange={(on) => void save(on)}
        />
        <span className="muted small">{w.enabled ? '動作中' : '停止中'}</span>
        {dirty && <span className="badge">未保存</span>}
        <span className="spacer" />
        <button
          className="btn small"
          disabled={busy}
          onClick={() => void run(true)}
          title="ファイルは変えずに、何をするかだけを確かめます"
        >
          <Eye size={13} /> 試しに実行
        </button>
        <button
          className="btn small"
          disabled={busy || problems.size > 0}
          onClick={() => void run(false)}
        >
          <Play size={13} /> 今すぐ実行
        </button>
        <button
          className="btn small"
          disabled={!saved}
          onClick={async () => {
            if (dirty) await save()
            const p = await window.api.workflows.exportFile(w.id).catch((e) => {
              toast('error', errorMessage(e))
              return null
            })
            if (p) toast('success', `書き出しました: ${p}`)
          }}
        >
          <Upload size={13} /> 書き出す
        </button>
        <button className="btn small btn-primary" disabled={!dirty} onClick={() => void save()}>
          <Save size={13} /> 保存
        </button>
      </div>

      <div className="wf-body card">
        {/* 部品 */}
        <aside className="wf-palette">
          {STEP_GROUPS.map((g) => (
            <section key={g.id}>
              <h5>{g.label}</h5>
              {(Object.keys(STEP_INFO) as StepType[])
                .filter((t) => STEP_INFO[t].group === g.id)
                .map((t) => {
                  const Icon = STEP_ICON[t]
                  return (
                    <button
                      key={t}
                      className="wf-part"
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData(DRAG_TYPE, `new:${t}`)
                        e.dataTransfer.effectAllowed = 'copy'
                      }}
                      onClick={() => insertStep(t)}
                      title={`${STEP_INFO[t].desc}（クリックで追加・ドラッグで好きな位置へ）`}
                    >
                      <Icon size={13} /> {STEP_INFO[t].label}
                    </button>
                  )
                })}
            </section>
          ))}
        </aside>

        {/* キャンバス */}
        <div className="wf-canvas" onClick={() => setInsertAt(null)}>
          <div className="wf-column">
            <div
              className={`wf-node trigger ${sel === 'trigger' ? 'sel' : ''} ${problems.has('trigger') ? 'bad' : ''}`}
              onClick={(e) => {
                e.stopPropagation()
                setSel('trigger')
              }}
            >
              <span className="wf-node-icon">
                <TIcon size={15} />
              </span>
              <div className="wf-node-text">
                <div className="wf-node-kind">きっかけ</div>
                <b>{TRIGGER_INFO[w.trigger.type].label}</b>
                <small>{triggerSummary(w.trigger, folders)}</small>
              </div>
              {problems.has('trigger') && (
                <span title={problems.get('trigger')}>
                  <CircleAlert size={14} className="wf-warn" />
                </span>
              )}
            </div>
            {w.steps.map((s, i) => {
              const Icon = STEP_ICON[s.type]
              const st = stepStatus(i)
              return (
                <div key={s.id} className="wf-item">
                  <Slot index={i} onDropStep={onDropStep} onAdd={(x) => setInsertAt(x)} />
                  <div
                    className={`wf-node ${sel === s.id ? 'sel' : ''} ${problems.has(s.id) ? 'bad' : ''} ${s.type === 'filter' ? 'filter' : ''}`}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData(DRAG_TYPE, `move:${s.id}`)
                      e.dataTransfer.effectAllowed = 'move'
                    }}
                    onClick={(e) => {
                      e.stopPropagation()
                      setSel(s.id)
                    }}
                  >
                    <span className="wf-node-icon">
                      <Icon size={15} />
                    </span>
                    <div className="wf-node-text">
                      <b>{STEP_INFO[s.type].label}</b>
                      <small>{stepSummary(s)}</small>
                    </div>
                    {problems.has(s.id) ? (
                      <span title={problems.get(s.id)}>
                        <CircleAlert size={14} className="wf-warn" />
                      </span>
                    ) : st ? (
                      <span className={`wf-dot ${st.status}`} title={`前回: ${st.message}`} />
                    ) : null}
                    <div className="wf-node-tools">
                      <button
                        className="btn-icon small ghost"
                        title="上へ"
                        disabled={i === 0}
                        onClick={(e) => {
                          e.stopPropagation()
                          moveStep(s.id, i - 1)
                        }}
                      >
                        <ArrowUp size={12} />
                      </button>
                      <button
                        className="btn-icon small ghost"
                        title="下へ"
                        disabled={i === w.steps.length - 1}
                        onClick={(e) => {
                          e.stopPropagation()
                          moveStep(s.id, i + 2)
                        }}
                      >
                        <ArrowDown size={12} />
                      </button>
                      <button
                        className="btn-icon small ghost danger"
                        title="消す"
                        onClick={(e) => {
                          e.stopPropagation()
                          removeStep(s.id)
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                  {s.type === 'filter' && (
                    <div className="wf-branch-note">当てはまらなければ ここで終わり</div>
                  )}
                </div>
              )
            })}
            <Slot index={w.steps.length} onDropStep={onDropStep} onAdd={(x) => setInsertAt(x)} />
            {insertAt !== null ? (
              <div className="wf-pick" onClick={(e) => e.stopPropagation()}>
                <div className="muted small">{insertAt + 1} 番目に追加する部品を選んでください</div>
                <div className="wf-pick-list">
                  {(Object.keys(STEP_INFO) as StepType[]).map((t) => {
                    const Icon = STEP_ICON[t]
                    return (
                      <button key={t} className="wf-part" onClick={() => insertStep(t, insertAt)}>
                        <Icon size={13} /> {STEP_INFO[t].label}
                      </button>
                    )
                  })}
                </div>
              </div>
            ) : (
              <div className={`wf-end ${problems.has('steps') ? 'bad' : ''}`}>
                {w.steps.length ? (
                  <>
                    <Check size={12} /> 終わり
                  </>
                ) : (
                  '左の部品をクリックして手順を追加'
                )}
              </div>
            )}
          </div>
        </div>

        {/* 設定 */}
        <aside className="wf-props">
          {sel === 'trigger' ? (
            <>
              <h4>
                <TIcon size={14} /> きっかけ
              </h4>
              <TriggerProps
                t={w.trigger}
                onChange={(trigger) => update({ ...w, trigger })}
                folders={folders}
                onAddFolder={addFolder}
              />
            </>
          ) : selected ? (
            <>
              <h4>
                {(() => {
                  const Icon = STEP_ICON[selected.type]
                  return <Icon size={14} />
                })()}{' '}
                {STEP_INFO[selected.type].label}
              </h4>
              <p className="muted small">{STEP_INFO[selected.type].desc}</p>
              <StepProps s={selected} onChange={setStep} />
              {selected.type === 'filter' && (
                <div className="wf-cond-preview muted small">
                  {condSummary(selected.cond) || '条件がありません'}
                </div>
              )}
            </>
          ) : (
            <p className="muted small">部品を選ぶと、ここで設定できます</p>
          )}
          {perms.length > 0 && (
            <div className="wf-perms">
              <div className="muted small">このワークフローが使う機能</div>
              <div className="wf-chips">
                {perms.map((p) => (
                  <span key={p} className="badge">
                    {p}
                  </span>
                ))}
              </div>
            </div>
          )}
        </aside>
      </div>

      {/* 前回の実行 */}
      <div className="wf-log card">
        {last ? (
          <>
            <span className={`wf-status ${last.status}`}>
              {last.dryRun ? '試し: ' : ''}
              {RUN_LABEL[last.status]}
            </span>
            <span className="muted small">{timeAgo(last.startedAt)}</span>
            <div className="wf-log-steps">
              {last.steps.map((s, i) => (
                <span key={i} className={`wf-log-step ${s.status}`} title={s.message}>
                  {s.status === 'ok' ? '✓' : s.status === 'error' ? '✕' : '–'} {s.label}
                  <em>{s.message.split('\n')[0]}</em>
                </span>
              ))}
            </div>
          </>
        ) : (
          <span className="muted small">
            まだ実行していません。「試しに実行」で、ファイルを変えずに動きを確かめられます
          </span>
        )}
      </div>
    </div>
  )
}
