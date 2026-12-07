/**
 * ワークフローの編集画面。キャンバスの上に、きっかけ → 手順を左から右へ並べる (線は直線で固定)。
 * 「並列」ブロックの中では、レーンごとに手順を同時に進められる。
 * 左の部品をクリック・ドラッグで追加し、右で選んだ部品の設定を変える
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  Check,
  CircleAlert,
  Eye,
  FolderPlus,
  FolderSync,
  Hand,
  Play,
  Plus,
  Power,
  Save,
  Search,
  StepForward,
  Trash2,
  Upload,
  X,
  Zap,
  ZoomIn,
  ZoomOut
} from 'lucide-react'
import {
  allSteps,
  COND_FIELDS,
  COND_GROUPS,
  DOC_KIND,
  FILE_KINDS,
  PICK_BY,
  SORT_BY,
  AI_STRENGTH,
  ASK_FIELDS,
  REVIEW_STEPS,
  isAutoTrigger,
  recipeSteps,
  STEP_GROUPS,
  STEP_INFO,
  TRIGGER_INFO,
  WEEKDAYS,
  condSummary,
  isGroup,
  stepSummary,
  type CondGroup,
  type CondRule,
  type FileEvent,
  type Recipe,
  type RunOptions,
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
import { useConfirm } from '../lib/confirm'
import { GateCards } from './WorkflowRunUI'
import { STEP_ICON } from '../lib/stepIcons'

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
    case 'schedule': {
      const days = t.weekdays?.length ? t.weekdays.map((d) => WEEKDAYS[d]).join('') + ' ' : '毎日 '
      return (
        (t.mode === 'daily' ? `${days}${t.time}` : `${t.minutes} 分ごと`) +
        (fname ? `・${fname}` : '')
      )
    }
    case 'manual':
      return t.inputs?.length
        ? `入力: ${t.inputs.map((i) => i.label || i.key).join('・')}`
        : fname
          ? `${fname} のファイルで`
          : 'ボタンで実行'
    case 'appStart':
      return fname ? `${fname} のファイルで` : '起動したとき'
  }
}

/* ---------------- 手順の木の操作 (一番上の列と、並列のレーン) ---------------- */

/** 手順を置く場所。block があれば、その並列ブロックの lane 番目のレーン */
interface Loc {
  block?: string
  lane?: number
  index: number
}

function editList(steps: Step[], loc: Omit<Loc, 'index'>, fn: (l: Step[]) => Step[]): Step[] {
  if (!loc.block) return fn(steps)
  return steps.map((s) =>
    s.id === loc.block && s.type === 'parallel'
      ? { ...s, lanes: s.lanes.map((l, i) => (i === loc.lane ? fn(l) : l)) }
      : s
  )
}

function findLoc(steps: Step[], id: string): Loc | null {
  const i = steps.findIndex((s) => s.id === id)
  if (i >= 0) return { index: i }
  for (const s of steps)
    if (s.type === 'parallel')
      for (let l = 0; l < s.lanes.length; l++) {
        const j = s.lanes[l].findIndex((x) => x.id === id)
        if (j >= 0) return { block: s.id, lane: l, index: j }
      }
  return null
}

function insertAt(steps: Step[], loc: Loc, step: Step): Step[] {
  return editList(steps, loc, (l) => {
    const next = [...l]
    next.splice(Math.max(0, Math.min(l.length, loc.index)), 0, step)
    return next
  })
}

function removeStepById(steps: Step[], id: string): Step[] {
  const loc = findLoc(steps, id)
  if (!loc) return steps
  return editList(steps, loc, (l) => l.filter((s) => s.id !== id))
}

function replaceStep(steps: Step[], s: Step): Step[] {
  const loc = findLoc(steps, s.id)
  if (!loc) return steps
  return editList(steps, loc, (l) => l.map((x) => (x.id === s.id ? s : x)))
}

const sameList = (a: Loc, b: Loc): boolean => a.block === b.block && a.lane === b.lane

/** id の手順を to へ動かす */
function moveStepTo(steps: Step[], id: string, to: Loc): Step[] {
  const from = findLoc(steps, id)
  const s = allSteps(steps).find((x) => x.id === id)
  if (!from || !s) return steps
  if (s.type === 'parallel' && to.block) return steps // 並列の中に並列は置けない
  if (to.block === id) return steps
  const index = sameList(from, to) && to.index > from.index ? to.index - 1 : to.index
  return insertAt(removeStepById(steps, id), { ...to, index }, s)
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

/** 実行時に聞く・確認して直す (手順ごと) */
function RunTimeOpts({
  s,
  manual,
  onChange
}: {
  s: Step
  manual: boolean
  onChange: (s: Step) => void
}): React.JSX.Element | null {
  const fields = ASK_FIELDS[s.type] ?? []
  const canReview = REVIEW_STEPS.includes(s.type)
  if (!fields.length && !canReview) return null
  const ask = s.ask ?? []
  const toggle = (key: string, on: boolean): void => {
    const next = on ? [...new Set([...ask, key])] : ask.filter((k) => k !== key)
    onChange({ ...s, ask: next.length ? next : undefined })
  }
  return (
    <div className="wf-runtime">
      {fields.length > 0 && (
        <>
          <h5>実行時に決める</h5>
          <p className="muted small">
            チェックした項目は、丸ボタンや「実行」から動かすときに、その場で入力・選択します（前回の値が最初から入ります）。
            {!manual && ' 自動で動くときは、上の設定の値を使います。'}
          </p>
          <div className="wf-runtime-list">
            {fields.map((f) => (
              <label key={f.key} className="wf-check">
                <input
                  type="checkbox"
                  checked={ask.includes(f.key)}
                  onChange={(e) => toggle(f.key, e.target.checked)}
                />
                {f.label}
              </label>
            ))}
          </div>
        </>
      )}
      {canReview && (
        <>
          <h5>確かめてから動かす</h5>
          <label className="wf-check">
            <input
              type="checkbox"
              checked={!!s.review}
              onChange={(e) => onChange({ ...s, review: e.target.checked || undefined })}
            />
            動かす前に予定を一覧で見せて、行き先・名前を直したり外したりできるようにする
          </label>
          {s.review && !manual && (
            <p className="muted small">自動で動くときは、通知を出して確認されるまで待ちます。</p>
          )}
        </>
      )}
    </div>
  )
}

/** AI の部品の共通の注意 */
function AiNote(): React.JSX.Element {
  return (
    <p className="muted small wf-ai-note">
      設定した
      AI（このパソコン内）で処理します。索引は不要で、対象のファイルの冒頭だけをその場で読みます。索引があればそれを使うので速くなります。
    </p>
  )
}

const VARS_HINT =
  '{{date}} {{time}} {{names}} {{count}} {{name}} {{folder}} {{newFolder}} {{project}} {{input.名前}} が使えます'

/** ボタンを並べた選択 (2〜5 個の選択肢) */
function Seg<T extends string>({
  value,
  options,
  onChange
}: {
  value: T
  options: [T, string][]
  onChange: (v: T) => void
}): React.JSX.Element {
  return (
    <div className="seg wf-seg-wrap">
      {options.map(([k, label]) => (
        <button key={k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>
          {label}
        </button>
      ))}
    </div>
  )
}

/* ---------------- 条件 ---------------- */

/** file: ファイルごとに絞り込む / run: 実行全体で 1 回だけ見る (もし〜なら) */
type CondScope = 'file' | 'run'

const DEFAULT_VALUE: Partial<Record<CondRule['field'], string>> = {
  kind: 'image',
  hasKind: 'ppt',
  newer: 'pdf',
  age: '7',
  count: '1'
}

/** 選べる条件 (今使っているものは、範囲の外でも残す) */
const fieldsFor = (scope: CondScope, current?: string): typeof COND_FIELDS =>
  COND_FIELDS.filter((x) => (scope === 'file' ? x.perFile : !x.perFile) || x.id === current)

function RuleRow({
  r,
  scope,
  onChange,
  onRemove
}: {
  r: CondRule
  scope: CondScope
  onChange: (r: CondRule) => void
  onRemove: () => void
}): React.JSX.Element {
  const f = COND_FIELDS.find((x) => x.id === r.field) ?? COND_FIELDS[0]
  const kinds = r.value.split(',').filter(Boolean)
  const fields = fieldsFor(scope, r.field)
  return (
    <div className="wf-rule">
      <select
        className="select"
        value={r.field}
        onChange={(e) => {
          const nf = COND_FIELDS.find((x) => x.id === e.target.value)!
          onChange({ field: nf.id, op: nf.ops[0].id, value: DEFAULT_VALUE[nf.id] ?? '' })
        }}
      >
        {COND_GROUPS.map((g) => {
          const list = fields.filter((x) => x.group === g.id)
          return list.length ? (
            <optgroup key={g.id} label={g.label}>
              {list.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </optgroup>
          ) : null
        })}
      </select>
      {r.field === 'kind' || r.field === 'hasKind' ? (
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
      ) : r.field === 'gitChanges' ? (
        <span className="muted small">対象のフォルダのリポジトリに</span>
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
  scope,
  onChange,
  onRemove
}: {
  g: CondGroup
  depth: number
  scope: CondScope
  onChange: (g: CondGroup) => void
  onRemove?: () => void
}): React.JSX.Element {
  const fresh = (): CondRule =>
    scope === 'file'
      ? { field: 'name', op: 'contains', value: '' }
      : { field: 'hasKind', op: 'is', value: 'ppt' }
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
            scope={scope}
            onChange={(x) => set(i, x)}
            onRemove={() => del(i)}
          />
        ) : (
          <RuleRow
            key={i}
            r={r}
            scope={scope}
            onChange={(x) => set(i, x)}
            onRemove={() => del(i)}
          />
        )
      )}
      <div className="wf-group-add">
        <button
          className="btn small"
          onClick={() => onChange({ ...g, rules: [...g.rules, fresh()] })}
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
                    rules: [fresh()]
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
  w,
  onChange,
  folders,
  onAddFolder
}: {
  w: Workflow
  onChange: (w: Workflow) => void
  folders: WatchFolder[]
  onAddFolder: () => Promise<string | null>
}): React.JSX.Element {
  const t = w.trigger
  const set = (trigger: Trigger): void => onChange({ ...w, trigger })
  const folderSelect = (value: string | undefined, optional: boolean): React.JSX.Element => (
    <div className="wf-path">
      <select
        className="select"
        value={value ?? ''}
        onChange={(e) => set({ ...t, folderId: e.target.value } as Trigger)}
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
          if (id) set({ ...t, folderId: id } as Trigger)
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
              title={TRIGGER_INFO[k].desc}
              onClick={() =>
                t.type !== k && set(newTrigger(k, 'folderId' in t ? (t.folderId ?? '') : ''))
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
                    set({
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
                    set({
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
              onChange={(e) => set({ ...t, pattern: e.target.value })}
            />
          </Field>
          <label className="wf-check">
            <input
              type="checkbox"
              checked={t.subfolders}
              onChange={(e) => set({ ...t, subfolders: e.target.checked })}
            />
            サブフォルダの中も見る
          </label>
          <label className="wf-check">
            <input
              type="checkbox"
              checked={t.whenClosed}
              onChange={(e) => set({ ...t, whenClosed: e.target.checked })}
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
              onChange={(e) => set({ ...t, quietSec: Math.max(1, Number(e.target.value) || 1) })}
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
                onClick={() => set({ ...t, mode: 'daily' })}
              >
                決まった時刻
              </button>
              <button
                className={t.mode === 'interval' ? 'on' : ''}
                onClick={() => set({ ...t, mode: 'interval' })}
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
                onChange={(e) => set({ ...t, time: e.target.value })}
              />
            </Field>
          ) : (
            <Field label="間隔（分）">
              <input
                className="input small num"
                type="number"
                min={1}
                value={t.minutes}
                onChange={(e) => set({ ...t, minutes: Math.max(1, Number(e.target.value) || 1) })}
              />
            </Field>
          )}
          <Field label="曜日" hint="何も選ばなければ毎日">
            <div className="wf-chips">
              {WEEKDAYS.map((d, i) => {
                const on = !!t.weekdays?.includes(i)
                return (
                  <button
                    key={d}
                    className={`chip-toggle ${on ? 'on' : ''}`}
                    onClick={() =>
                      set({
                        ...t,
                        weekdays: on
                          ? (t.weekdays ?? []).filter((x) => x !== i)
                          : [...(t.weekdays ?? []), i].sort()
                      })
                    }
                  >
                    {d}
                  </button>
                )
              })}
              <button
                className="btn small"
                onClick={() => set({ ...t, weekdays: [1, 2, 3, 4, 5] })}
              >
                平日
              </button>
            </div>
          </Field>
          <label className="wf-check">
            <input
              type="checkbox"
              checked={!!t.catchUp}
              onChange={(e) => set({ ...t, catchUp: e.target.checked })}
            />
            アプリを閉じていて逃した予定は、起動時に 1 回だけ実行する
          </label>
        </>
      )}
      {t.type === 'manual' && (
        <Field
          label="実行するときに聞く項目"
          hint="{{input.名前}} で手順の中で使えます（例: {{input.name}}）"
        >
          {(t.inputs ?? []).map((inp, i) => {
            const setInp = (patch: Partial<typeof inp>): void =>
              set({
                ...t,
                inputs: (t.inputs ?? []).map((x, j) => (j === i ? { ...x, ...patch } : x))
              })
            return (
              <div key={i} className="wf-input-row">
                <input
                  className="input small"
                  value={inp.key}
                  placeholder="名前 (英数字)"
                  onChange={(e) => setInp({ key: e.target.value })}
                />
                <input
                  className="input small"
                  value={inp.label}
                  placeholder="表示名"
                  onChange={(e) => setInp({ label: e.target.value })}
                />
                <select
                  className="select"
                  value={inp.kind}
                  onChange={(e) => setInp({ kind: e.target.value as 'text' | 'folder' })}
                >
                  <option value="text">文字</option>
                  <option value="folder">フォルダ</option>
                </select>
                <input
                  className="input small"
                  value={inp.default}
                  placeholder="初期値"
                  onChange={(e) => setInp({ default: e.target.value })}
                />
                <button
                  className="btn-icon small ghost"
                  title="この項目を消す"
                  onClick={() => set({ ...t, inputs: (t.inputs ?? []).filter((_, j) => j !== i) })}
                >
                  <X size={13} />
                </button>
              </div>
            )
          })}
          <button
            className="btn small"
            onClick={() =>
              set({
                ...t,
                inputs: [
                  ...(t.inputs ?? []),
                  {
                    key: `value${(t.inputs?.length ?? 0) + 1}`,
                    label: '',
                    kind: 'text',
                    default: ''
                  }
                ]
              })
            }
          >
            <Plus size={12} /> 項目を追加
          </button>
        </Field>
      )}
      {t.type !== 'file' && (
        <Field
          label="対象のフォルダ（任意）"
          hint="選ぶと、そのフォルダ直下のファイルを手順に渡します"
        >
          {folderSelect(t.folderId, true)}
        </Field>
      )}
      {isAutoTrigger(t) && (
        <label className="wf-check wf-guard">
          <input
            type="checkbox"
            checked={w.guard !== false}
            onChange={(e) => onChange({ ...w, guard: e.target.checked })}
          />
          自動で動くとき、git push・コマンド実行・ごみ箱へ の前に承認を待つ
        </label>
      )}
    </>
  )
}

function StepProps({
  s,
  onChange,
  recipes,
  onLane
}: {
  s: Step
  onChange: (s: Step) => void
  recipes: Recipe[]
  onLane: (op: 'add' | 'remove', lane?: number) => void
}): React.JSX.Element {
  switch (s.type) {
    case 'filter':
    case 'if':
      return (
        <>
          <p className="muted small">
            {s.type === 'filter'
              ? 'ファイルを 1 つずつ見ます。1 つも残らなければ、ここで終わります。'
              : '実行ごとに 1 回だけ見ます。ファイルは減らしません。'}
          </p>
          <GroupEditor
            g={s.cond}
            depth={0}
            scope={s.type === 'filter' ? 'file' : 'run'}
            onChange={(cond) => onChange({ ...s, cond })}
          />
          <div className="wf-cond-preview muted small">
            {condSummary(s.cond) || '条件がありません'}
          </div>
          {s.type === 'if' && (
            <p className="muted small">
              「フォルダ」は、丸ボタンから実行したときは開いているフォルダ、それ以外は監視フォルダ・対象のフォルダです。
            </p>
          )}
        </>
      )
    case 'pick':
      return (
        <>
          <Field label="並べ替える基準">
            <Seg
              value={s.by}
              options={Object.entries(PICK_BY) as [typeof s.by, string][]}
              onChange={(by) => onChange({ ...s, by })}
            />
          </Field>
          <Field label="順番">
            <Seg
              value={s.order}
              options={[
                ['desc', s.by === 'mtime' ? '新しい順' : s.by === 'size' ? '大きい順' : 'Z → A'],
                ['asc', s.by === 'mtime' ? '古い順' : s.by === 'size' ? '小さい順' : 'A → Z']
              ]}
              onChange={(order) => onChange({ ...s, order })}
            />
          </Field>
          <Field label="残す件数" hint="0 なら、並べ替えるだけで全部残します">
            <input
              className="input small num"
              type="number"
              min={0}
              value={s.limit}
              onChange={(e) => onChange({ ...s, limit: Math.max(0, Number(e.target.value) || 0) })}
            />
          </Field>
        </>
      )
    case 'open':
      return (
        <>
          <Field label="開くもの">
            <Seg
              value={s.what}
              options={[
                ['folder', 'フォルダを表示'],
                ['files', 'ファイルをアプリで開く']
              ]}
              onChange={(what) => onChange({ ...s, what })}
            />
          </Field>
          <p className="muted small">
            {s.what === 'files'
              ? '対象のファイルを、それぞれの既定のアプリで開きます（最大 10 件）。'
              : '「フォルダを作る」で作ったフォルダ、なければ対象のファイルのある場所をエクスプローラーで表示します。'}
          </p>
        </>
      )
    case 'mkdir':
      return (
        <>
          <Field
            label="フォルダの名前"
            hint="{{date}} 日付 / {{time}} 時刻 / {{input.名前}} が使えます"
          >
            <input
              className="input small"
              value={s.name}
              onChange={(e) => onChange({ ...s, name: e.target.value })}
            />
          </Field>
          <Field label="作る場所（任意）" hint="空欄なら対象のフォルダの中。相対パスもOK">
            <FolderInputBox value={s.parent} onChange={(parent) => onChange({ ...s, parent })} />
          </Field>
          <p className="muted small">
            同じ名前があればそれを使います。後の手順の移動先などに <code>{'{{newFolder}}'}</code>{' '}
            と書くと、このフォルダになります。
          </p>
        </>
      )
    case 'sort':
      return (
        <>
          <Field label="分け方">
            <Seg
              value={s.by}
              options={
                Object.entries(SORT_BY).map(([k, v]) => [k, `${v}ごと`]) as [typeof s.by, string][]
              }
              onChange={(by) => onChange({ ...s, by })}
            />
          </Field>
          <Field
            label="仕分け先（任意）"
            hint="空欄なら対象のフォルダの中に「画像」「2025-06」などを作ります"
          >
            <FolderInputBox value={s.dest} onChange={(dest) => onChange({ ...s, dest })} />
          </Field>
          <p className="muted small">日付は、ファイルの更新日時で分けます。</p>
        </>
      )
    case 'cleanEmpty':
      return (
        <>
          <Field
            label="片付けるフォルダ（任意）"
            hint="空欄なら対象のフォルダ。この中の空のフォルダを探します"
          >
            <FolderInputBox value={s.dest} onChange={(dest) => onChange({ ...s, dest })} />
          </Field>
          <p className="muted small">
            中身のないフォルダ（中に空のフォルダしかないものも）をごみ箱へ移します。.git
            などの隠しフォルダは触りません。
          </p>
        </>
      )
    case 'unzip':
      return (
        <>
          <Field
            label="展開先（任意）"
            hint="空欄なら圧縮ファイルと同じ場所に、同じ名前のフォルダで"
          >
            <FolderInputBox value={s.dest} onChange={(dest) => onChange({ ...s, dest })} />
          </Field>
          <label className="wf-check">
            <input
              type="checkbox"
              checked={s.trashAfter}
              onChange={(e) => onChange({ ...s, trashAfter: e.target.checked })}
            />
            展開したら、元の圧縮ファイルをごみ箱へ
          </label>
          <p className="muted small">zip 以外（7z・rar など）は 7-Zip が必要です。</p>
        </>
      )
    case 'newDoc':
      return (
        <>
          <Field label="種類">
            <Seg
              value={s.kind}
              options={Object.entries(DOC_KIND) as [typeof s.kind, string][]}
              onChange={(kind) => onChange({ ...s, kind })}
            />
          </Field>
          <Field
            label="ファイル名"
            hint={`${s.kind === 'text' ? '拡張子を付けなければ .txt。' : ''}{{date}} / {{input.名前}} が使えます`}
          >
            <input
              className="input small"
              value={s.name}
              onChange={(e) => onChange({ ...s, name: e.target.value })}
            />
          </Field>
          <Field label="作る場所（任意）" hint="空欄なら対象のフォルダ">
            <FolderInputBox value={s.dir} onChange={(dir) => onChange({ ...s, dir })} />
          </Field>
          {s.kind !== 'text' && (
            <label className="wf-check">
              <input
                type="checkbox"
                checked={s.withImages}
                onChange={(e) => onChange({ ...s, withImages: e.target.checked })}
              />
              対象の画像を貼り付ける（
              {s.kind === 'ppt'
                ? '1 枚ずつスライドに'
                : s.kind === 'word'
                  ? '1 枚ずつページに'
                  : 'シートに'}
              ）
            </label>
          )}
          <p className="muted small">
            作ったファイルが、次の手順の対象になります（「開く」につなげると便利です）。
          </p>
        </>
      )
    case 'list':
      return (
        <>
          <Field label="形式">
            <Seg
              value={s.format}
              options={[
                ['csv', 'CSV（Excel で開ける）'],
                ['txt', 'テキスト']
              ]}
              onChange={(format) => onChange({ ...s, format })}
            />
          </Field>
          <Field label="ファイル名" hint="{{date}} / {{input.名前}} が使えます">
            <input
              className="input small"
              value={s.name}
              onChange={(e) => onChange({ ...s, name: e.target.value })}
            />
          </Field>
          <Field label="置く場所（任意）" hint="空欄なら対象のフォルダ">
            <FolderInputBox value={s.dir} onChange={(dir) => onChange({ ...s, dir })} />
          </Field>
          <p className="muted small">
            名前・フォルダ・サイズ・更新日時を書き出します。対象のファイルはそのまま次へ進みます。
          </p>
        </>
      )
    case 'aiFilter':
      return (
        <>
          <Field label="探す内容" hint="例: 見積書 / 来期の予算について / 会議のメモ">
            <input
              className="input small"
              value={s.query}
              placeholder="どんな内容のファイルを残すか"
              onChange={(e) => onChange({ ...s, query: e.target.value })}
            />
          </Field>
          <Field
            label="見本のファイル（任意）"
            hint="指定すると、このファイルに似ているものを残します"
          >
            <div className="wf-path">
              <input
                className="input small"
                value={s.sample}
                onChange={(e) => onChange({ ...s, sample: e.target.value })}
              />
              <button
                className="btn small"
                onClick={async () => {
                  const f = await window.api.selectFile('見本のファイルを選ぶ')
                  if (f) onChange({ ...s, sample: f })
                }}
              >
                選ぶ…
              </button>
            </div>
          </Field>
          <Field label="残し方">
            <Seg
              value={s.keep}
              options={[
                ['similar', '近いものだけ'],
                ['top', '近い順に件数で']
              ]}
              onChange={(keep) => onChange({ ...s, keep })}
            />
          </Field>
          {s.keep === 'similar' ? (
            <Field label="厳しさ">
              <Seg
                value={s.strength}
                options={Object.entries(AI_STRENGTH) as [typeof s.strength, string][]}
                onChange={(strength) => onChange({ ...s, strength })}
              />
            </Field>
          ) : (
            <Field label="残す件数">
              <input
                className="input small num"
                type="number"
                min={1}
                value={s.limit}
                onChange={(e) =>
                  onChange({ ...s, limit: Math.max(1, Number(e.target.value) || 1) })
                }
              />
            </Field>
          )}
          <AiNote />
        </>
      )
    case 'aiSort':
      return (
        <>
          <Field
            label="分ける先（任意）"
            hint="読点か改行で区切る。空欄なら仕分け先に今あるフォルダへ分けます"
          >
            <textarea
              className="input small"
              rows={2}
              value={s.labels}
              placeholder="見積書、請求書、議事録"
              onChange={(e) => onChange({ ...s, labels: e.target.value })}
            />
          </Field>
          <Field label="仕分け先（任意）" hint="空欄なら対象のフォルダの中">
            <FolderInputBox value={s.dest} onChange={(dest) => onChange({ ...s, dest })} />
          </Field>
          <Field label="どれにも近くないとき" hint="空欄なら動かしません">
            <input
              className="input small"
              value={s.other}
              placeholder="その他"
              onChange={(e) => onChange({ ...s, other: e.target.value })}
            />
          </Field>
          <p className="muted small">
            フォルダの名前と、中にあるファイルの名前を手がかりに、いちばん近いフォルダへ移します。まず「試しに実行」で行き先を確かめるのがおすすめです。
          </p>
          <AiNote />
        </>
      )
    case 'aiSummary':
      return (
        <>
          <Field label="要約のしかた">
            <Seg
              value={s.each ? 'each' : 'one'}
              options={[
                ['one', 'まとめて 1 つ'],
                ['each', '1 件ずつ']
              ]}
              onChange={(v) => onChange({ ...s, each: v === 'each' })}
            />
          </Field>
          <Field label="ファイル名" hint="拡張子は .md。{{date}} / {{input.名前}} が使えます">
            <input
              className="input small"
              value={s.name}
              onChange={(e) => onChange({ ...s, name: e.target.value })}
            />
          </Field>
          <Field label="置く場所（任意）" hint="空欄なら対象のフォルダ">
            <FolderInputBox value={s.dir} onChange={(dir) => onChange({ ...s, dir })} />
          </Field>
          <p className="muted small">
            文書・テキストだけを要約します（一度に 30
            件まで）。要約用のモデルが必要です。対象のファイルはそのまま次へ進みます。
          </p>
          <AiNote />
        </>
      )
    case 'approve':
      return (
        <>
          <Field label="確認の文" hint={VARS_HINT}>
            <input
              className="input small"
              value={s.message}
              onChange={(e) => onChange({ ...s, message: e.target.value })}
            />
          </Field>
          <Field label="待つ上限（分）" hint="0 なら、決めるまでずっと待ちます">
            <input
              className="input small num"
              type="number"
              min={0}
              value={s.timeoutMin}
              onChange={(e) =>
                onChange({ ...s, timeoutMin: Math.max(0, Number(e.target.value) || 0) })
              }
            />
          </Field>
          {s.timeoutMin > 0 && (
            <Field label="時間切れのとき">
              <div className="seg">
                <button
                  className={s.onTimeout === 'stop' ? 'on' : ''}
                  onClick={() => onChange({ ...s, onTimeout: 'stop' })}
                >
                  止める
                </button>
                <button
                  className={s.onTimeout === 'continue' ? 'on' : ''}
                  onClick={() => onChange({ ...s, onTimeout: 'continue' })}
                >
                  続ける
                </button>
              </div>
            </Field>
          )}
          <p className="muted small">
            待っている間は、通知とワークフロー画面のカードで「承認 / 却下」を選べます。
          </p>
        </>
      )
    case 'parallel':
      return (
        <>
          <Field label="次へ進むのは">
            <div className="seg">
              <button
                className={s.join === 'all' ? 'on' : ''}
                onClick={() => onChange({ ...s, join: 'all' })}
              >
                すべて終わったら
              </button>
              <button
                className={s.join === 'any' ? 'on' : ''}
                onClick={() => onChange({ ...s, join: 'any' })}
              >
                どれか 1 つ成功したら
              </button>
            </div>
          </Field>
          <Field label={`レーン（${s.lanes.length} 本・最大 4 本）`}>
            {s.lanes.map((l, i) => (
              <div key={i} className="wf-lane-row">
                <span>
                  レーン {i + 1}:{' '}
                  {l.length ? l.map((x) => STEP_INFO[x.type].label).join(' → ') : '空'}
                </span>
                {s.lanes.length > 2 && (
                  <button
                    className="btn-icon small ghost danger"
                    title="このレーンを消す"
                    onClick={() => onLane('remove', i)}
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            ))}
            <button
              className="btn small"
              disabled={s.lanes.length >= 4}
              onClick={() => onLane('add')}
            >
              <Plus size={12} /> レーンを追加
            </button>
          </Field>
          <p className="muted small">
            各レーンには同じファイルが渡されます。同じリポジトリへの git
            操作は自動で順番待ちになります。
          </p>
        </>
      )
    case 'recipe': {
      const r = recipes.find((x) => x.id === s.recipeId)
      return (
        <>
          <Field label="レシピ" hint="レシピは「レシピ」タブで作れます">
            <select
              className="select"
              value={s.recipeId}
              onChange={(e) => onChange({ ...s, recipeId: e.target.value })}
            >
              <option value="">選んでください</option>
              {recipes.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="作る場所（親フォルダ）" hint="例: {{input.folder}}">
            <FolderInputBox
              value={s.parentDir}
              onChange={(parentDir) => onChange({ ...s, parentDir })}
            />
          </Field>
          <Field label="プロジェクト名" hint="例: {{input.name}}">
            <input
              className="input small"
              value={s.name}
              onChange={(e) => onChange({ ...s, name: e.target.value })}
            />
          </Field>
          {r && (
            <div className="wf-recipe-preview">
              <div className="muted small">このレシピで行うこと</div>
              <ol>
                {recipeSteps(r).map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ol>
            </div>
          )}
          <p className="muted small">
            この後の git の手順は、作ったフォルダ（{'{{project}}'}）を自動で使います。
          </p>
        </>
      )
    }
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
          <Field label="その中のフォルダ（任意）" hint="例: {{date}}（無ければ作ります）">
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
          <Field label="リポジトリ" hint="空欄なら、作ったプロジェクトかファイルのあるリポジトリ">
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
        <Field label="リポジトリ" hint="空欄なら、作ったプロジェクトかファイルのあるリポジトリ">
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
          <Field label="実行するフォルダ（任意）" hint="空欄なら作ったプロジェクト・監視フォルダ">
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
  loc,
  onDropStep,
  onAdd,
  label
}: {
  loc: Loc
  onDropStep: (loc: Loc, data: string) => void
  onAdd: (loc: Loc) => void
  label?: string
}): React.JSX.Element {
  const [over, setOver] = useState(false)
  return (
    <div
      className={`wf-slot ${over ? 'over' : ''} ${label ? 'empty' : ''}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(DRAG_TYPE)) return
        e.preventDefault()
        e.stopPropagation()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.stopPropagation()
        setOver(false)
        const d = e.dataTransfer.getData(DRAG_TYPE)
        if (d) onDropStep(loc, d)
      }}
    >
      <span className="wf-line" />
      <button
        className="wf-plus"
        title="ここに手順を追加（左の部品を選ぶか、ここへドラッグ）"
        onClick={(e) => {
          e.stopPropagation()
          onAdd(loc)
        }}
      >
        <Plus size={12} />
        {label && <span>{label}</span>}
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
  /** 実行する (入力が必要ならフォームを出す) */
  onLaunch: (w: Workflow, o: RunOptions) => void
}

export function WorkflowEditor({
  initial,
  state,
  runs,
  onBack,
  onLaunch
}: Props): React.JSX.Element {
  const toast = useToast()
  const ask = useConfirm()
  const [w, setW] = useState<Workflow>(initial)
  const [dirty, setDirty] = useState(false)
  /** 'trigger' か手順の id */
  const [sel, setSel] = useState<string>('trigger')
  /** 次に追加する場所 */
  const [insertLoc, setInsertLoc] = useState<Loc | null>(null)
  const [zoom, setZoom] = useState(1)
  // 左の部品の絞り込み (名前・説明で探す)
  const [partQuery, setPartQuery] = useState('')
  const partsOf = (group: string): StepType[] => {
    const q = partQuery.trim().toLowerCase()
    return (Object.keys(STEP_INFO) as StepType[]).filter(
      (t) =>
        STEP_INFO[t].group === group &&
        (!q || `${STEP_INFO[t].label} ${STEP_INFO[t].desc}`.toLowerCase().includes(q))
    )
  }
  const canvasRef = useRef<HTMLDivElement>(null)
  const folders = state?.folders ?? []
  const recipes = state?.recipes ?? []
  const problems = useMemo(() => problemsOf(w, state), [w, state])
  const saved = state?.workflows.find((x) => x.id === w.id)
  const myRuns = runs.filter((r) => r.workflowId === w.id)
  const last = myRuns[0]
  const steps = allSteps(w.steps)

  // Ctrl + ホイールで拡大・縮小
  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const onWheel = (e: WheelEvent): void => {
      if (!e.ctrlKey) return
      e.preventDefault()
      setZoom((z) => Math.min(1.5, Math.max(0.5, Math.round((z - e.deltaY / 1000) * 100) / 100)))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const update = (next: Workflow): void => {
    setW(next)
    setDirty(true)
  }
  const setSteps = (s: Step[]): void => update({ ...w, steps: s })

  /** 選んでいる手順の後ろ (無ければ一番後ろ) */
  const defaultLoc = (): Loc => {
    const loc = findLoc(w.steps, sel)
    if (!loc) return { index: w.steps.length }
    return { ...loc, index: loc.index + 1 }
  }
  const insertStep = (type: StepType, at?: Loc): void => {
    const loc = at ?? insertLoc ?? defaultLoc()
    if (type === 'parallel' && loc.block) {
      toast('info', '並列の中に並列は置けません')
      return
    }
    const s = newStep(type)
    setSteps(insertAt(w.steps, loc, s))
    setSel(s.id)
    setInsertLoc(null)
  }
  const removeStep = (id: string): void => {
    setSteps(removeStepById(w.steps, id))
    setSel('trigger')
  }
  const shiftStep = (id: string, d: -1 | 1): void => {
    const loc = findLoc(w.steps, id)
    if (!loc) return
    setSteps(moveStepTo(w.steps, id, { ...loc, index: loc.index + (d > 0 ? 2 : -1) }))
  }
  const onDropStep = (loc: Loc, data: string): void => {
    if (data.startsWith('new:')) insertStep(data.slice(4) as StepType, loc)
    else if (data.startsWith('move:')) {
      const id = data.slice(5)
      const s = steps.find((x) => x.id === id)
      if (s?.type === 'parallel' && loc.block) return toast('info', '並列の中に並列は置けません')
      setSteps(moveStepTo(w.steps, id, loc))
    }
  }
  const editLanes = (block: string, op: 'add' | 'remove', lane?: number): void => {
    setSteps(
      w.steps.map((s) =>
        s.id === block && s.type === 'parallel'
          ? {
              ...s,
              lanes:
                op === 'add' ? [...s.lanes, []].slice(0, 4) : s.lanes.filter((_, i) => i !== lane)
            }
          : s
      )
    )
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
      return next
    } catch (e) {
      toast('error', errorMessage(e))
      return null
    }
  }

  const run = async (o: RunOptions): Promise<void> => {
    const ok = dirty || !saved ? await save() : w
    if (ok) onLaunch(ok, o)
  }

  // 前回の実行で、それぞれの手順がどうだったか
  const lastLog = (id: string): WorkflowRun['steps'][number] | undefined =>
    last ? [...last.steps].reverse().find((s) => s.stepId === id) : undefined
  const waitingAt = new Set(
    myRuns.flatMap((r) => (r.gates ?? []).map((g) => g.stepId).filter(Boolean) as string[])
  )

  const selected = steps.find((s) => s.id === sel)
  const TIcon = TRIGGER_ICON[w.trigger.type]
  const perms = permsOf(w)

  const node = (s: Step, list: Step[], i: number): React.JSX.Element => {
    const Icon = STEP_ICON[s.type]
    const st = lastLog(s.id)
    return (
      <div
        key={s.id}
        className={`wf-node ${sel === s.id ? 'sel' : ''} ${problems.has(s.id) ? 'bad' : ''} t-${s.type} ${waitingAt.has(s.id) ? 'waiting' : ''}`}
        draggable
        onDragStart={(e) => {
          e.stopPropagation()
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
          <small>{stepSummary(s, recipes)}</small>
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
            title="前へ"
            disabled={i === 0}
            onClick={(e) => {
              e.stopPropagation()
              shiftStep(s.id, -1)
            }}
          >
            <ArrowLeft size={12} />
          </button>
          <button
            className="btn-icon small ghost"
            title="後ろへ"
            disabled={i === list.length - 1}
            onClick={(e) => {
              e.stopPropagation()
              shiftStep(s.id, 1)
            }}
          >
            <ArrowRight size={12} />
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
        {s.type === 'filter' && <div className="wf-branch-note">当てはまらなければ終わり</div>}
      </div>
    )
  }

  /** 1 本の列 (一番上、またはレーン) を描く */
  const row = (list: Step[], base: Omit<Loc, 'index'>): React.JSX.Element[] => {
    const out: React.JSX.Element[] = [
      <Slot
        key="s0"
        loc={{ ...base, index: 0 }}
        onDropStep={onDropStep}
        onAdd={setInsertLoc}
        label={!list.length && base.block ? 'ここへ' : undefined}
      />
    ]
    list.forEach((s, i) => {
      if (s.type === 'parallel') {
        const Icon = STEP_ICON.parallel
        out.push(
          <div
            key={s.id}
            className={`wf-par ${sel === s.id ? 'sel' : ''} ${problems.has(s.id) ? 'bad' : ''}`}
            onClick={(e) => {
              e.stopPropagation()
              setSel(s.id)
            }}
          >
            <div
              className="wf-par-head"
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(DRAG_TYPE, `move:${s.id}`)
                e.dataTransfer.effectAllowed = 'move'
              }}
            >
              <Icon size={13} />
              <b>並列</b>
              <span className="muted small">
                {s.join === 'all' ? 'すべて終わったら次へ' : 'どれか 1 つで次へ'}
              </span>
              {problems.has(s.id) && (
                <span title={problems.get(s.id)}>
                  <CircleAlert size={13} className="wf-warn" />
                </span>
              )}
              <span className="spacer" />
              <button
                className="btn-icon small ghost"
                title="レーンを追加"
                disabled={s.lanes.length >= 4}
                onClick={(e) => {
                  e.stopPropagation()
                  editLanes(s.id, 'add')
                }}
              >
                <Plus size={12} />
              </button>
              <button
                className="btn-icon small ghost danger"
                title="並列ブロックを消す（中の手順も消えます）"
                onClick={(e) => {
                  e.stopPropagation()
                  removeStep(s.id)
                }}
              >
                <Trash2 size={12} />
              </button>
            </div>
            {s.lanes.map((lane, li) => (
              <div key={li} className="wf-lane">
                <span className="wf-lane-no">{li + 1}</span>
                {row(lane, { block: s.id, lane: li })}
              </div>
            ))}
          </div>
        )
      } else out.push(node(s, list, i))
      out.push(
        <Slot
          key={`s${i + 1}`}
          loc={{ ...base, index: i + 1 }}
          onDropStep={onDropStep}
          onAdd={setInsertLoc}
        />
      )
    })
    return out
  }

  return (
    <div className="wf-editor">
      <div className="tabbar app-drag">
        <button
          className="btn-icon"
          title="一覧へ戻る"
          onClick={async () => {
            if (
              dirty &&
              !(await ask({
                title: '保存していない変更があります',
                message: '変更を破棄して一覧へ戻りますか？',
                okLabel: '破棄して戻る',
                warn: true
              }))
            )
              return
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
          title={w.enabled ? 'オン' : 'オフ'}
          onChange={(on) => void save(on)}
        />
        <span className="muted small">{w.enabled ? '動作中' : '停止中'}</span>
        {dirty && <span className="badge">未保存</span>}
        <span className="spacer" />
        <button
          className="btn small"
          onClick={() => void run({ dry: true })}
          title="ファイルは変えずに、何をするかだけを確かめます"
        >
          <Eye size={13} /> <span className="btn-label">試しに実行</span>
        </button>
        <button
          className="btn small"
          disabled={problems.size > 0}
          onClick={() => void run({ stepMode: true })}
          title="1 つずつ止まりながら実行します（実際に実行します）"
        >
          <StepForward size={13} /> <span className="btn-label">ステップ実行</span>
        </button>
        <button
          className="btn small"
          title="今すぐ実行"
          disabled={problems.size > 0}
          onClick={() => void run({})}
        >
          <Play size={13} /> <span className="btn-label">今すぐ実行</span>
        </button>
        <button
          title="共有用のファイルに書き出す"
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
          <Upload size={13} /> <span className="btn-label">書き出す</span>
        </button>
        <button className="btn small btn-primary" disabled={!dirty} onClick={() => void save()}>
          <Save size={13} /> 保存
        </button>
      </div>

      <GateCards runs={runs} workflowId={w.id} />

      <div className="wf-body card">
        {/* 部品 */}
        <aside className="wf-palette">
          <div className="wf-palette-search">
            <Search size={12} />
            <input
              value={partQuery}
              placeholder="部品を探す"
              onChange={(e) => setPartQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && setPartQuery('')}
            />
          </div>
          {!STEP_GROUPS.some((g) => partsOf(g.id).length) && (
            <p className="muted small wf-palette-none">見つかりません</p>
          )}
          {STEP_GROUPS.filter((g) => partsOf(g.id).length).map((g) => (
            <section key={g.id}>
              <h5>{g.label}</h5>
              {partsOf(g.id).map((t) => {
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

        {/* キャンバス (左から右へ) */}
        <div className="wf-canvas" ref={canvasRef} onClick={() => setInsertLoc(null)}>
          <div className="wf-zoom">
            <button
              className="btn-icon small ghost"
              title="縮小"
              onClick={() => setZoom((z) => Math.max(0.5, Math.round((z - 0.1) * 10) / 10))}
            >
              <ZoomOut size={13} />
            </button>
            <button
              className="btn small ghost"
              title="元の大きさ（Ctrl + ホイールでも変えられます）"
              onClick={() => setZoom(1)}
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              className="btn-icon small ghost"
              title="拡大"
              onClick={() => setZoom((z) => Math.min(1.5, Math.round((z + 0.1) * 10) / 10))}
            >
              <ZoomIn size={13} />
            </button>
          </div>
          {insertLoc && (
            <div className="wf-pick" onClick={(e) => e.stopPropagation()}>
              <div className="muted small">
                {insertLoc.block ? 'レーンに' : ''}追加する部品を選んでください
              </div>
              {STEP_GROUPS.map((g) => {
                const list = (Object.keys(STEP_INFO) as StepType[]).filter(
                  (t) => STEP_INFO[t].group === g.id && !(t === 'parallel' && insertLoc.block)
                )
                return list.length ? (
                  <div key={g.id} className="wf-pick-group">
                    <h6>{g.label}</h6>
                    <div className="wf-pick-list">
                      {list.map((t) => {
                        const Icon = STEP_ICON[t]
                        return (
                          <button
                            key={t}
                            className="wf-part"
                            title={STEP_INFO[t].desc}
                            onClick={() => insertStep(t, insertLoc)}
                          >
                            <Icon size={13} /> {STEP_INFO[t].label}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ) : null
              })}
            </div>
          )}
          <div className="wf-flow-row" style={{ zoom }}>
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
            {row(w.steps, {})}
            <div className={`wf-end ${problems.has('steps') ? 'bad' : ''}`}>
              {w.steps.length ? (
                <>
                  <Check size={12} /> 終わり
                </>
              ) : (
                '左の部品をクリックして手順を追加'
              )}
            </div>
          </div>
        </div>

        {/* 設定 */}
        <aside className="wf-props">
          {sel === 'trigger' ? (
            <>
              <h4>
                <TIcon size={14} /> きっかけ
              </h4>
              <TriggerProps w={w} onChange={update} folders={folders} onAddFolder={addFolder} />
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
              <StepProps
                s={selected}
                onChange={(s) => setSteps(replaceStep(w.steps, s))}
                recipes={recipes}
                onLane={(op, lane) => editLanes(selected.id, op, lane)}
              />
              <RunTimeOpts
                s={selected}
                manual={w.trigger.type === 'manual'}
                onChange={(s) => setSteps(replaceStep(w.steps, s))}
              />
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
                  {s.status === 'ok' ? '✓' : s.status === 'error' ? '✕' : '–'}{' '}
                  {s.lane ? `[${s.lane}] ` : ''}
                  {s.label}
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
