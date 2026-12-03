/**
 * 右下に常にある丸ボタン。カーソルを合わせる (または Ctrl+O) と、
 * 機能の丸が同心円状に広がる。選ぶとその機能の画面が開く。
 */
import { useEffect, useRef } from 'react'
import {
  Plus,
  Sparkles,
  GitBranch,
  FileOutput,
  FolderPlus,
  FilePlus2,
  LayoutPanelLeft,
  Workflow
} from 'lucide-react'
import { ACTIONS, showCombo, type ActionId } from '../lib/shortcuts'
import { useKeyMap } from '../lib/keymap'

const ICON: Record<ActionId, typeof Plus> = {
  ai: Sparkles,
  git: GitBranch,
  pdf: FileOutput,
  project: FolderPlus,
  newFile: FilePlus2,
  organize: LayoutPanelLeft,
  flow: Workflow
}

/** 内側の輪に 3 つ、外側の輪に 4 つ (左 → 上へ) */
const RINGS = [
  { r: 84, angles: [180, 225, 270] },
  { r: 150, angles: [186, 214, 242, 270] }
]

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  onAction: (id: ActionId) => void
  shortcuts: Record<ActionId, string>
}

export function RadialMenu({ open, onOpenChange, onAction, shortcuts }: Props): React.JSX.Element {
  const menuKey = useKeyMap().commands.menu
  const closeTimer = useRef<number | null>(null)
  const ref = useRef<HTMLDivElement>(null)

  const enter = (): void => {
    if (closeTimer.current) window.clearTimeout(closeTimer.current)
    onOpenChange(true)
  }
  const leave = (): void => {
    if (closeTimer.current) window.clearTimeout(closeTimer.current)
    closeTimer.current = window.setTimeout(() => onOpenChange(false), 220)
  }

  // 外をクリックしたら閉じる
  useEffect(() => {
    if (!open) return
    const down = (e: MouseEvent): void => {
      if (!ref.current?.contains(e.target as Node)) onOpenChange(false)
    }
    window.addEventListener('mousedown', down)
    return () => window.removeEventListener('mousedown', down)
  }, [open, onOpenChange])

  const slots = RINGS.flatMap((ring) => ring.angles.map((a) => ({ r: ring.r, a })))

  return (
    <div ref={ref} className={`radial ${open ? 'open' : ''}`} onMouseLeave={leave}>
      <div className="radial-ring r1" />
      <div className="radial-ring r2" />
      {ACTIONS.map((act, i) => {
        const { r, a } = slots[i]
        const rad = (a * Math.PI) / 180
        const x = Math.cos(rad) * r
        const y = Math.sin(rad) * r
        const Icon = ICON[act.id]
        return (
          <button
            key={act.id}
            className="radial-item"
            style={
              {
                '--x': `${x}px`,
                '--y': `${y}px`,
                transitionDelay: open ? `${i * 25}ms` : '0ms'
              } as React.CSSProperties
            }
            tabIndex={open ? 0 : -1}
            onMouseEnter={enter}
            onClick={() => {
              onOpenChange(false)
              onAction(act.id)
            }}
            aria-label={act.label}
          >
            <Icon size={17} />
            <span className="radial-label">
              <strong>{act.label}</strong>
              <kbd>{showCombo(shortcuts[act.id])}</kbd>
            </span>
          </button>
        )
      })}
      <button
        className="radial-main"
        onMouseEnter={enter}
        onClick={() => onOpenChange(!open)}
        title={`機能メニュー (${showCombo(menuKey)})`}
        aria-label="機能メニュー"
      >
        <Plus size={22} />
      </button>
    </div>
  )
}
