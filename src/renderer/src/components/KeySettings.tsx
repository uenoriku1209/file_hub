/** キー操作の一覧と割り当ての変更 (コマンド画面) */
import { useState } from 'react'
import { Keyboard, RotateCcw, Search } from 'lucide-react'
import { ACTIONS, comboOf, showCombo } from '../lib/shortcuts'
import {
  COMMANDS,
  COMMAND_GROUPS,
  DEFAULT_COMMAND_KEYS,
  FIXED_KEYS,
  isDefaultKeys,
  keyProblem,
  resetKeys,
  setActionKey,
  setCommandKey,
  useKeyMap
} from '../lib/keymap'
import { DEFAULT_SHORTCUTS } from '../lib/shortcuts'

function KeyInput({
  value,
  isDefault,
  onChange,
  problem
}: {
  value: string
  isDefault: boolean
  onChange: (v: string) => void
  problem: (combo: string) => string | null
}): React.JSX.Element {
  const [recording, setRecording] = useState(false)
  const [msg, setMsg] = useState('')
  return (
    <div className="shortcut-cell">
      <button
        className={`shortcut-input ${recording ? 'rec' : ''} ${isDefault ? '' : 'changed'}`}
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
          const t = problem(c)
          if (t) {
            setMsg(t)
            return
          }
          onChange(c)
          setRecording(false)
        }}
        title="押してから、割り当てたいキーを押してください（Esc でやめる）"
      >
        {recording ? 'キーを押してください…' : <kbd>{showCombo(value)}</kbd>}
      </button>
      {msg && <span className="form-error">{msg}</span>}
    </div>
  )
}

export function KeySettings(): React.JSX.Element {
  const keys = useKeyMap()
  const [q, setQ] = useState('')
  const match = (label: string, combo: string, hint = ''): boolean => {
    const t = q.trim().toLowerCase()
    return !t || (label + hint + combo + showCombo(combo)).toLowerCase().includes(t)
  }

  return (
    <div className="card key-settings">
      <div className="card-title row">
        <span>
          <Keyboard size={13} /> キー操作（押して変更できます）
        </span>
        <div className="key-tools">
          <div className="search">
            <Search size={14} />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="操作・キーで絞り込み"
            />
          </div>
          <button className="btn small" disabled={isDefaultKeys(keys)} onClick={resetKeys}>
            <RotateCcw size={13} /> すべて標準に戻す
          </button>
        </div>
      </div>
      <div className="key-groups">
        {COMMAND_GROUPS.map((g) => {
          const cmds = COMMANDS.filter(
            (c) => c.group === g.id && match(c.label, keys.commands[c.id], c.hint)
          )
          const acts =
            g.id === 'app' ? ACTIONS.filter((a) => match(a.label, keys.actions[a.id], a.hint)) : []
          if (!cmds.length && !acts.length) return null
          return (
            <section key={g.id} className="key-group">
              <h4>{g.label}</h4>
              {cmds.map((c) => (
                <div key={c.id} className="shortcut-row">
                  <div>
                    <strong>{c.label}</strong>
                    {c.hint && <div className="muted small">{c.hint}</div>}
                  </div>
                  <KeyInput
                    value={keys.commands[c.id]}
                    isDefault={keys.commands[c.id] === DEFAULT_COMMAND_KEYS[c.id]}
                    onChange={(v) => setCommandKey(c.id, v)}
                    problem={(combo) => keyProblem(keys, combo, { kind: 'command', id: c.id })}
                  />
                </div>
              ))}
              {acts.map((a) => (
                <div key={a.id} className="shortcut-row">
                  <div>
                    <strong>{a.label}</strong>
                    <div className="muted small">{a.hint}</div>
                  </div>
                  <KeyInput
                    value={keys.actions[a.id]}
                    isDefault={keys.actions[a.id] === DEFAULT_SHORTCUTS[a.id]}
                    onChange={(v) => setActionKey(a.id, v)}
                    problem={(combo) => keyProblem(keys, combo, { kind: 'action', id: a.id })}
                  />
                </div>
              ))}
            </section>
          )
        })}
        <section className="key-group">
          <h4>変えられない操作</h4>
          {FIXED_KEYS.filter(([k, v]) => match(v, k)).map(([k, v]) => (
            <div key={k} className="shortcut-row fixed">
              <strong>{v}</strong>
              <kbd>{showCombo(k)}</kbd>
            </div>
          ))}
        </section>
      </div>
    </div>
  )
}
