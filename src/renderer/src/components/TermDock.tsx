/**
 * ターミナルの入れ物。タブ / プレビューの下 / 小窓 のどれでも、
 * 同じ要素のまま見た目だけ変える (シェルを作り直さずに切り替えられる)
 */
import { useEffect, useRef, useState } from 'react'
import { GripHorizontal } from 'lucide-react'
import type { TermMode } from './TerminalPanel'

interface Pip {
  w: number
  h: number
  /** 右下からの距離 */
  r: number
  b: number
}

const DEFAULT_PIP: Pip = { w: 440, h: 250, r: 14, b: 76 }

function load<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key)
    return v ? { ...fallback, ...(JSON.parse(v) as T) } : fallback
  } catch {
    return fallback
  }
}
function save(key: string, v: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(v))
  } catch {
    /* 保存できなくても動く */
  }
}

const clamp = (v: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(Math.max(lo, hi), v))

export function TermDock({
  mode,
  shown,
  children
}: {
  mode: TermMode
  shown: boolean
  children: React.ReactNode
}): React.JSX.Element {
  const [splitH, setSplitH] = useState(() => load('term.split', { h: 260 }).h)
  const [pip, setPip] = useState<Pip>(() => load('term.pip', DEFAULT_PIP))
  const [dragging, setDragging] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => save('term.split', { h: splitH }), [splitH])
  useEffect(() => save('term.pip', pip), [pip])

  // 欄が小さくなったら、小窓が外にはみ出さないよう収める
  useEffect(() => {
    const card = ref.current?.parentElement
    if (!card || mode !== 'pip' || !shown) return
    const fitIn = (): void => {
      const { width, height } = card.getBoundingClientRect()
      if (!width || !height) return
      setPip((p) => {
        const w = clamp(p.w, 240, width - 16)
        const h = clamp(p.h, 140, height - 60)
        const r = clamp(p.r, 0, width - w)
        const b = clamp(p.b, 0, height - h)
        return w === p.w && h === p.h && r === p.r && b === p.b ? p : { w, h, r, b }
      })
    }
    fitIn()
    const ro = new ResizeObserver(fitIn)
    ro.observe(card)
    return () => ro.disconnect()
  }, [mode, shown])

  const startDrag = (e: React.PointerEvent, kind: 'split' | 'move' | 'size'): void => {
    if (e.button !== 0) return
    const card = ref.current?.parentElement
    if (!card) return
    e.preventDefault()
    const cb = card.getBoundingClientRect()
    const sx = e.clientX
    const sy = e.clientY
    const h0 = splitH
    const p0 = pip
    setDragging(true)
    const move = (ev: PointerEvent): void => {
      const dx = ev.clientX - sx
      const dy = ev.clientY - sy
      if (kind === 'split') setSplitH(clamp(h0 - dy, 120, cb.height - 160))
      else if (kind === 'move')
        setPip({
          ...p0,
          r: clamp(p0.r - dx, 0, cb.width - p0.w),
          b: clamp(p0.b - dy, 0, cb.height - p0.h)
        })
      else
        setPip({
          ...p0,
          w: clamp(p0.w - dx, 240, cb.width - p0.r - 8),
          h: clamp(p0.h - dy, 140, cb.height - p0.b - 50)
        })
    }
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      setDragging(false)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const cls = mode === 'tab' ? 'panel-body' : mode === 'split' ? 'term-dock-split' : 'term-dock-pip'
  const style: React.CSSProperties | undefined =
    mode === 'split'
      ? { height: splitH }
      : mode === 'pip'
        ? { width: pip.w, height: pip.h, right: pip.r, bottom: pip.b }
        : undefined

  return (
    <div
      ref={ref}
      className={`${cls} ${shown ? '' : 'hidden'} ${dragging ? 'dragging' : ''}`}
      style={style}
    >
      {mode === 'split' && (
        <div
          className="term-dock-handle"
          title="ドラッグで高さを変える"
          onPointerDown={(e) => startDrag(e, 'split')}
        />
      )}
      {mode === 'pip' && (
        <div
          className="term-pip-grip"
          title="ドラッグで移動"
          onPointerDown={(e) => startDrag(e, 'move')}
        >
          <GripHorizontal size={14} />
        </div>
      )}
      {mode === 'pip' && (
        <div
          className="term-pip-size"
          title="ドラッグで大きさを変える"
          onPointerDown={(e) => startDrag(e, 'size')}
        />
      )}
      {children}
    </div>
  )
}
