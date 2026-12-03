/**
 * 確認画面 (Windows 標準の confirm() の代わり)。
 * const ask = useConfirm(); if (!(await ask({ message: '削除しますか？', danger: true }))) return
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode
} from 'react'
import { AlertTriangle, HelpCircle, Trash2 } from 'lucide-react'

export interface ConfirmOptions {
  /** 太字の見出し (省略すると message の 1 行目) */
  title?: string
  message: string
  okLabel?: string
  cancelLabel?: string
  /** 消す・取り消せない操作 (赤いボタン) */
  danger?: boolean
  /** 注意 (黄色のアイコン) */
  warn?: boolean
}

type Ask = (o: ConfirmOptions | string) => Promise<boolean>

const Ctx = createContext<Ask>(async (o) => window.confirm(typeof o === 'string' ? o : o.message))

interface Pending extends ConfirmOptions {
  resolve: (v: boolean) => void
}

export function ConfirmProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const [queue, setQueue] = useState<Pending[]>([])
  const ask = useCallback<Ask>(
    (o) =>
      new Promise<boolean>((resolve) => {
        const opts = typeof o === 'string' ? { message: o } : o
        setQueue((q) => [...q, { ...opts, resolve }])
      }),
    []
  )
  const cur = queue[0]
  const done = (v: boolean): void => {
    cur?.resolve(v)
    setQueue((q) => q.slice(1))
  }
  return (
    <Ctx.Provider value={ask}>
      {children}
      {cur && <ConfirmDialog key={queue.length + cur.message} o={cur} onDone={done} />}
    </Ctx.Provider>
  )
}

function ConfirmDialog({
  o,
  onDone
}: {
  o: ConfirmOptions
  onDone: (v: boolean) => void
}): React.JSX.Element {
  const okRef = useRef<HTMLButtonElement>(null)
  const lines = o.message.split('\n')
  const title = o.title ?? lines[0]
  const body = o.title ? o.message : lines.slice(1).join('\n').trim()
  const Icon = o.danger ? Trash2 : o.warn ? AlertTriangle : HelpCircle

  useEffect(() => {
    okRef.current?.focus()
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onDone(false)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onDone])

  return (
    <div className="cf-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onDone(false)}>
      <div
        className={`cf-dialog ${o.danger ? 'danger' : o.warn ? 'warn' : ''}`}
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="cf-icon">
          <Icon size={22} />
        </div>
        <div className="cf-title">{title}</div>
        {body && <div className="cf-body">{body}</div>}
        <div className="cf-actions">
          <button className="cf-btn" onClick={() => onDone(false)}>
            {o.cancelLabel ?? 'やめる'}
          </button>
          <button ref={okRef} className="cf-btn primary" onClick={() => onDone(true)}>
            {o.okLabel ?? (o.danger ? '削除する' : 'OK')}
          </button>
        </div>
      </div>
    </div>
  )
}

export function useConfirm(): Ask {
  return useContext(Ctx)
}
