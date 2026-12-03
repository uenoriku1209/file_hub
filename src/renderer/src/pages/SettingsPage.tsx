import { useEffect, useState } from 'react'
import {
  Palette,
  RotateCcw,
  Sun,
  Moon,
  Keyboard,
  Sparkles,
  ShieldCheck,
  AlertTriangle,
  Loader2,
  Check,
  Save
} from 'lucide-react'
import { DEFAULT_AI_SETTINGS, type AiSettings } from '../../../shared/ai'
import {
  ACTIONS,
  DEFAULT_SHORTCUTS,
  MENU_SHORTCUT,
  RESERVED,
  comboOf,
  showCombo,
  type ActionId
} from '../lib/shortcuts'
import { errorMessage } from '../lib/format'
import { useToast } from '../lib/toast'
import {
  ACCENT_PRESETS,
  COLOR_KEYS,
  DEFAULT_COLORS,
  fromHex,
  toHex,
  type ColorKey,
  type ColorOverrides,
  type Rgb,
  type Theme
} from '../lib/colors'

interface Props {
  theme: Theme
  onTheme: (t: Theme) => void
  colors: ColorOverrides
  onColors: (c: ColorOverrides) => void
  shortcuts: Record<ActionId, string>
  onShortcuts: (s: Record<ActionId, string>) => void
}

const CHANNELS = [
  { i: 0, name: 'R', label: '赤' },
  { i: 1, name: 'G', label: '緑' },
  { i: 2, name: 'B', label: '青' }
] as const

/** 0〜255 の数字欄 (全角数字も受け付ける) */
function ChannelInput({
  value,
  onChange
}: {
  value: number
  onChange: (n: number) => void
}): React.JSX.Element {
  const [text, setText] = useState(String(value))
  useEffect(() => setText(String(value)), [value])
  return (
    <input
      className="input rgb-num"
      type="text"
      inputMode="numeric"
      value={text}
      onChange={(e) => {
        const digits = e.target.value
          .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
          .replace(/\D/g, '')
          .slice(0, 3)
        setText(digits)
        if (digits !== '') onChange(Math.min(255, Number(digits)))
      }}
      onBlur={() => setText(String(value))}
    />
  )
}

function HexInput({
  value,
  onChange
}: {
  value: Rgb
  onChange: (c: Rgb) => void
}): React.JSX.Element {
  const hex = toHex(value)
  const [text, setText] = useState(hex)
  useEffect(() => setText(hex), [hex])
  return (
    <input
      className="input rgb-hex"
      value={text}
      spellCheck={false}
      onChange={(e) => {
        setText(e.target.value)
        const c = fromHex(e.target.value)
        if (c) onChange(c)
      }}
      onBlur={() => setText(hex)}
    />
  )
}

function ColorRow({
  label,
  hint,
  value,
  changed,
  onChange,
  onReset
}: {
  label: string
  hint: string
  value: Rgb
  changed: boolean
  onChange: (c: Rgb) => void
  onReset: () => void
}): React.JSX.Element {
  const setChannel = (i: number, n: number): void => {
    const next = [...value] as Rgb
    next[i] = n
    onChange(next)
  }
  return (
    <div className="color-row">
      <div className="color-head">
        <label className="color-swatch" style={{ background: toHex(value) }} title="色を選ぶ">
          <input
            type="color"
            value={toHex(value)}
            onChange={(e) => onChange(fromHex(e.target.value)!)}
          />
        </label>
        <div className="color-name">
          <strong>
            {label}
            {changed && <span className="color-changed">変更済み</span>}
          </strong>
          <span className="muted">{hint}</span>
        </div>
        <HexInput value={value} onChange={onChange} />
        <button
          className="btn-icon small"
          title="標準の色に戻す"
          disabled={!changed}
          onClick={onReset}
        >
          <RotateCcw size={14} />
        </button>
      </div>
      <div className="rgb-sliders">
        {CHANNELS.map(({ i, name, label: chLabel }) => {
          const from = [...value] as Rgb
          const to = [...value] as Rgb
          from[i] = 0
          to[i] = 255
          return (
            <div key={name} className="rgb-line" title={chLabel}>
              <span className="rgb-label">{name}</span>
              <input
                type="range"
                className="rgb-range"
                min={0}
                max={255}
                value={value[i]}
                style={{
                  background: `linear-gradient(90deg, ${toHex(from)}, ${toHex(to)})`
                }}
                onChange={(e) => setChannel(i, Number(e.target.value))}
              />
              <ChannelInput value={value[i]} onChange={(n) => setChannel(i, n)} />
            </div>
          )
        })}
      </div>
    </div>
  )
}

/* ---------------- ショートカット ---------------- */

function ShortcutInput({
  value,
  onChange,
  taken
}: {
  value: string
  onChange: (v: string) => void
  taken: (combo: string) => string | null
}): React.JSX.Element {
  const [recording, setRecording] = useState(false)
  const [msg, setMsg] = useState('')
  return (
    <div className="shortcut-cell">
      <button
        className={`shortcut-input ${recording ? 'rec' : ''}`}
        onClick={() => {
          setRecording(true)
          setMsg('')
        }}
        onBlur={() => setRecording(false)}
        onKeyDown={(e) => {
          if (!recording) return
          e.preventDefault()
          e.stopPropagation()
          if (e.key === 'Escape') return setRecording(false)
          const c = comboOf(e)
          if (!c) return
          if (!c.includes('Ctrl') && !c.includes('Alt') && !/^F\d+$/.test(c)) {
            setMsg('Ctrl / Alt と組み合わせてください')
            return
          }
          const t = taken(c)
          if (t) {
            setMsg(t)
            return
          }
          onChange(c)
          setRecording(false)
        }}
      >
        {recording ? 'キーを押してください…' : <kbd>{showCombo(value)}</kbd>}
      </button>
      {msg && <span className="form-error">{msg}</span>}
    </div>
  )
}

const KEY_HELP: [string, string][] = [
  ['Ctrl+C / X / V', 'コピー / 切り取り / 貼り付け（エクスプローラーとも共通）'],
  ['Ctrl+D', '複製'],
  ['Ctrl+Z', '元に戻す（名前の変更・移動・コピー・フォルダ作成）'],
  ['Ctrl+A', 'すべて選択（Ctrl / Shift + クリックで複数選択）'],
  ['Delete', 'ごみ箱へ'],
  ['F2', '名前の変更'],
  ['Alt+← / →', '戻る / 進む（マウスの戻る・進むボタンも可）'],
  ['Alt+↑', '上のフォルダ'],
  ['Ctrl+T / W', '新しいタブ / タブを閉じる'],
  ['Ctrl+Tab', '次のタブ'],
  ['Ctrl+L', 'パスを入力して移動'],
  ['Ctrl+F', 'ファイル名で検索'],
  ['Ctrl+Shift+N', '新しいフォルダ'],
  ['F5', '読み直し（普段は自動で更新されます）']
]

function ShortcutSection({
  shortcuts,
  onShortcuts
}: {
  shortcuts: Record<ActionId, string>
  onShortcuts: (s: Record<ActionId, string>) => void
}): React.JSX.Element {
  const changed = ACTIONS.some((a) => shortcuts[a.id] !== DEFAULT_SHORTCUTS[a.id])
  return (
    <section className="card settings-card">
      <div className="card-title row">
        <span>
          <Keyboard size={13} /> ショートカット
        </span>
        <button
          className="btn small"
          disabled={!changed}
          onClick={() => onShortcuts({ ...DEFAULT_SHORTCUTS })}
        >
          <RotateCcw size={13} /> 標準に戻す
        </button>
      </div>
      <div className="settings-body">
        <p className="muted small">
          右下の丸ボタンの機能を開くキーです。<kbd>{showCombo(MENU_SHORTCUT)}</kbd>{' '}
          で丸ボタンを開き、開いている間は最後の文字キー（例: Git なら G）だけでも選べます。
          キーの欄を押してから、割り当てたいキーを押してください。
        </p>
        <div className="shortcut-table">
          {ACTIONS.map((a) => (
            <div key={a.id} className="shortcut-row">
              <div>
                <strong>{a.label}</strong>
                <div className="muted small">{a.hint}</div>
              </div>
              <ShortcutInput
                value={shortcuts[a.id]}
                onChange={(v) => onShortcuts({ ...shortcuts, [a.id]: v })}
                taken={(c) => {
                  if (RESERVED.includes(c)) return `${showCombo(c)} はファイル操作で使っています`
                  const other = ACTIONS.find((x) => x.id !== a.id && shortcuts[x.id] === c)
                  return other ? `「${other.label}」で使っています` : null
                }}
              />
            </div>
          ))}
        </div>
        <details className="key-help">
          <summary>ファイル一覧のキー操作</summary>
          <div className="key-grid">
            {KEY_HELP.map(([k, v]) => (
              <div key={k} className="key-row">
                <kbd>{showCombo(k)}</kbd>
                <span>{v}</span>
              </div>
            ))}
          </div>
        </details>
      </div>
    </section>
  )
}

/* ---------------- ローカル AI ---------------- */

const isLocal = (url: string): boolean =>
  /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|[\w-]+\.localhost)(:|\/|$)/i.test(url.trim())

function AiSection(): React.JSX.Element {
  const toast = useToast()
  const [s, setS] = useState<AiSettings | null>(null)
  const [saved, setSaved] = useState<AiSettings | null>(null)
  const [models, setModels] = useState<string[] | null>(null)
  const [testing, setTesting] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    window.api.ai
      .loadSettings()
      .then((v) => {
        setS(v)
        setSaved(v)
      })
      .catch(() => setS({ ...DEFAULT_AI_SETTINGS }))
  }, [])

  if (!s)
    return (
      <section className="card settings-card">
        <div className="settings-body">
          <Loader2 className="spin" size={16} />
        </div>
      </section>
    )
  const set = (patch: Partial<AiSettings>): void => setS({ ...s, ...patch })
  const dirty = JSON.stringify(s) !== JSON.stringify(saved)
  const local = isLocal(s.endpoint)

  const test = async (): Promise<void> => {
    setTesting(true)
    setMsg(null)
    try {
      const list = await window.api.ai.models(s)
      setModels(list)
      setMsg({ ok: true, text: `接続できました（モデル ${list.length} 個）` })
    } catch (e) {
      setModels(null)
      setMsg({ ok: false, text: errorMessage(e) })
    } finally {
      setTesting(false)
    }
  }
  const save = async (): Promise<void> => {
    try {
      const v = await window.api.ai.saveSettings(s)
      setS(v)
      setSaved(v)
      toast('success', 'AI の設定を保存しました')
    } catch (e) {
      toast('error', errorMessage(e))
    }
  }
  const missing = (m: string): boolean =>
    !!models && !!m && !models.some((x) => x === m || x === `${m}:latest`)

  return (
    <section className="card settings-card">
      <div className="card-title row">
        <span>
          <Sparkles size={13} /> ローカル AI
        </span>
        <span className={`badge ${local ? 'ok' : 'danger'}`}>
          <ShieldCheck size={12} /> {local ? 'このパソコン内で処理' : '外部サーバー'}
        </span>
      </div>
      <div className="settings-body">
        <p className="muted small">
          ファイルの検索（Embedding）・要約・整理の提案を、このパソコンで動く AI で行います。
          Ollama（おすすめ）や LM Studio などを起動して、使うモデルを入れておいてください。
          作った索引はこのパソコンの中だけに保存されます。
        </p>
        <div className="field-row">
          <div className="field">
            <label>種類</label>
            <select
              className="input"
              value={s.provider}
              onChange={(e) => {
                const provider = e.target.value as AiSettings['provider']
                set({
                  provider,
                  endpoint:
                    provider === 'ollama' ? 'http://localhost:11434' : 'http://localhost:1234/v1'
                })
              }}
            >
              <option value="ollama">Ollama</option>
              <option value="openai">OpenAI 互換（LM Studio / llama.cpp など）</option>
            </select>
          </div>
          <div className="field">
            <label>接続先 (URL)</label>
            <input
              className="input"
              value={s.endpoint}
              onChange={(e) => set({ endpoint: e.target.value })}
            />
          </div>
        </div>
        <div className="field-row">
          <div className="field">
            <label>要約に使うモデル（空欄なら要約なし）</label>
            <input
              className="input"
              list="ai-models"
              value={s.chatModel}
              placeholder="なし（検索・整理は Embedding だけで動きます）"
              onChange={(e) => set({ chatModel: e.target.value })}
            />
            {missing(s.chatModel) && (
              <span className="form-error">
                このモデルは入っていません（例: ollama pull {s.chatModel}）
              </span>
            )}
          </div>
          <div className="field">
            <label>検索に使う Embedding モデル</label>
            <input
              className="input"
              list="ai-models"
              value={s.embedModel}
              placeholder="bge-m3"
              onChange={(e) => set({ embedModel: e.target.value })}
            />
            {missing(s.embedModel) && (
              <span className="form-error">
                このモデルは入っていません（例: ollama pull {s.embedModel}）
              </span>
            )}
          </div>
          <datalist id="ai-models">
            {models?.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </div>
        {s.provider === 'openai' && (
          <div className="field">
            <label>API キー（必要なサーバーだけ）</label>
            <input
              className="input"
              type="password"
              value={s.apiKey}
              autoComplete="off"
              onChange={(e) => set({ apiKey: e.target.value })}
            />
          </div>
        )}
        {!local && (
          <div className="callout danger">
            <AlertTriangle size={15} />
            <div>
              接続先がこのパソコンではありません。使うと、ファイルの内容がそのサーバーへ送られます。
              <label className="check-line">
                <input
                  type="checkbox"
                  checked={s.allowRemote}
                  onChange={(e) => set({ allowRemote: e.target.checked })}
                />
                内容を理解したうえで、外部への送信を許可する
              </label>
            </div>
          </div>
        )}
        <div className="settings-foot">
          {msg && (
            <span className={msg.ok ? 'ok-text' : 'form-error'}>
              {msg.ok ? <Check size={13} /> : <AlertTriangle size={13} />} {msg.text}
            </span>
          )}
          <span className="spacer" />
          <button className="btn small" onClick={test} disabled={testing}>
            {testing ? <Loader2 size={13} className="spin" /> : <Check size={13} />} 接続を確認
          </button>
          <button className="btn small btn-primary" onClick={save} disabled={!dirty}>
            <Save size={13} /> 保存
          </button>
        </div>
        <p className="muted small">
          はじめての方へ: Ollama を入れて、ターミナルで <code>ollama pull bge-m3</code> と{' '}
          <code>ollama pull qwen2.5:7b</code> を実行すると使えるようになります。
        </p>
      </div>
    </section>
  )
}

/* ---------------- 画面 ---------------- */

export function SettingsPage({
  theme,
  onTheme,
  colors,
  onColors,
  shortcuts,
  onShortcuts
}: Props): React.JSX.Element {
  // 編集するテーマ (最初は今のテーマ)。違うほうを選ぶと画面もそちらに切り替える
  const set = colors[theme]
  const current = (key: ColorKey): Rgb => set[key] ?? DEFAULT_COLORS[theme][key]
  const update = (patch: Partial<Record<ColorKey, Rgb | undefined>>): void => {
    const next = { ...set }
    for (const [k, v] of Object.entries(patch) as [ColorKey, Rgb | undefined][]) {
      if (v === undefined) delete next[k]
      else next[k] = v
    }
    onColors({ ...colors, [theme]: next })
  }
  const changedCount = Object.keys(set).length

  return (
    <div className="page settings-page">
      <div className="tabbar">
        <span className="page-title">設定</span>
      </div>
      <div className="settings-scroll">
        <section className="card settings-card">
          <div className="card-title row">
            <span>
              <Palette size={13} /> 画面の色
            </span>
            <div className="settings-actions">
              <div className="seg">
                <button className={theme === 'light' ? 'on' : ''} onClick={() => onTheme('light')}>
                  <Sun size={13} /> ライト
                </button>
                <button className={theme === 'dark' ? 'on' : ''} onClick={() => onTheme('dark')}>
                  <Moon size={13} /> ダーク
                </button>
              </div>
              <button
                className="btn small"
                disabled={changedCount === 0}
                onClick={() => onColors({ ...colors, [theme]: {} })}
              >
                <RotateCcw size={13} /> 標準に戻す
              </button>
            </div>
          </div>

          <div className="settings-body">
            <div className="preset-row">
              <span className="preset-title">アクセントの例</span>
              {ACCENT_PRESETS.map((p) => (
                <button
                  key={p.name}
                  className="preset"
                  title={p.name}
                  onClick={() => update({ accent: p.accent, accent2: p.accent2 })}
                >
                  <span
                    className="preset-dot"
                    style={{
                      background: `linear-gradient(135deg, ${toHex(p.accent)}, ${toHex(p.accent2)})`
                    }}
                  />
                  {p.name}
                </button>
              ))}
            </div>

            <div className="color-grid">
              {COLOR_KEYS.map(({ key, label, hint }) => (
                <ColorRow
                  key={key}
                  label={label}
                  hint={hint}
                  value={current(key)}
                  changed={!!set[key]}
                  onChange={(c) => update({ [key]: c })}
                  onReset={() => update({ [key]: undefined })}
                />
              ))}
            </div>
          </div>
        </section>

        <ShortcutSection shortcuts={shortcuts} onShortcuts={onShortcuts} />
        <AiSection />
      </div>
    </div>
  )
}
