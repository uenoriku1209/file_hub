/**
 * 「実行時に決める」項目の入力欄 (丸ボタンの実行画面・一覧の実行ボタンで共通)。
 * 前回入れた値を覚えておき、次も最初から入れておく
 */
import { FileSearch, FolderOpen } from 'lucide-react'
import { askedFields, STEP_INFO, type Step, type Workflow } from '../../../shared/workflow'
import { STEP_ICON } from '../lib/stepIcons'
import { store } from '../lib/store'

export type AskValues = Record<string, Record<string, string>>

const keyOf = (w: Workflow): string => `wf.ask.${w.id}`

/** 前回の値 (なければワークフローの設定の値) */
export function initialAsks(w: Workflow | null): AskValues {
  if (!w) return {}
  let last: AskValues = {}
  try {
    last = JSON.parse(store.get(keyOf(w)) ?? '{}') as AskValues
  } catch {
    /* 壊れていたら使わない */
  }
  const out: AskValues = {}
  for (const f of askedFields(w.steps)) {
    const cur = String((f.step as unknown as Record<string, unknown>)[f.key] ?? '')
    out[f.step.id] = { ...out[f.step.id], [f.key]: last[f.step.id]?.[f.key] ?? cur }
  }
  return out
}

export function saveAsks(w: Workflow, v: AskValues): void {
  store.set(keyOf(w), JSON.stringify(v))
}

/** 入っていない必須の項目 (最初の 1 つ) */
export function missingAsk(w: Workflow | null, v: AskValues): string | null {
  if (!w) return null
  for (const f of askedFields(w.steps)) {
    const val = v[f.step.id]?.[f.key]?.trim() ?? ''
    if (f.required && !val) return f.label
    // 意味で絞り込む: 探す内容か見本のどちらかは要る
    if (f.step.type === 'aiFilter' && f.key === 'query' && !val) {
      const sample = v[f.step.id]?.sample ?? f.step.sample
      if (!sample.trim()) return f.label
    }
  }
  return null
}

/** この項目を聞くか (出力先の欄と重ならないようにする) */
export const isAsked = (s: Step, key: string): boolean => !!s.ask?.includes(key)

export function AskFields({
  w,
  values,
  onChange,
  onEnter
}: {
  w: Workflow
  values: AskValues
  onChange: (v: AskValues) => void
  onEnter?: () => void
}): React.JSX.Element | null {
  const fields = askedFields(w.steps)
  if (!fields.length) return null
  const set = (s: Step, key: string, val: string): void =>
    onChange({ ...values, [s.id]: { ...values[s.id], [key]: val } })
  const many = new Set(fields.map((f) => f.step.id)).size > 1
  return (
    <div className="ask-fields">
      {fields.map((f) => {
        const Icon = STEP_ICON[f.step.type]
        const v = values[f.step.id]?.[f.key] ?? ''
        return (
          <div key={f.step.id + f.key} className="qr-field">
            <label>
              <Icon size={12} /> {many ? `${STEP_INFO[f.step.type].label}：` : ''}
              {f.label}
              {f.required && <span className="ask-req">必須</span>}
            </label>
            <div className="wf-path">
              <input
                className="input small"
                value={v}
                placeholder={
                  f.kind === 'folder'
                    ? 'フォルダ（相対パスなら対象のフォルダの中）'
                    : f.kind === 'file'
                      ? 'ファイル'
                      : ''
                }
                onChange={(e) => set(f.step, f.key, e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && onEnter?.()}
              />
              {f.kind === 'folder' && (
                <button
                  className="btn small"
                  onClick={async () => {
                    const d = await window.api.selectFolder(f.label)
                    if (d) set(f.step, f.key, d)
                  }}
                >
                  <FolderOpen size={13} /> 選ぶ…
                </button>
              )}
              {f.kind === 'file' && (
                <button
                  className="btn small"
                  onClick={async () => {
                    const d = await window.api.selectFile(f.label)
                    if (d) set(f.step, f.key, d)
                  }}
                >
                  <FileSearch size={13} /> 選ぶ…
                </button>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
