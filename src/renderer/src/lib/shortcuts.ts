/** 右下の丸ボタンの機能と、そのショートカット (設定で変えられる) */
import { isMac } from './platform'

export type ActionId = 'git' | 'pdf' | 'project' | 'newFile' | 'organize' | 'ai'

export const ACTIONS: { id: ActionId; label: string; hint: string }[] = [
  { id: 'ai', label: 'AI', hint: 'ローカル AI で検索・要約・整理' },
  { id: 'git', label: 'Git', hint: 'コミット・プッシュ・ブランチ' },
  { id: 'pdf', label: 'PDF化', hint: '選択中 (なければ表示中) のファイルを PDF に' },
  { id: 'project', label: 'プロジェクト', hint: '環境構築済みのプロジェクトを作成' },
  { id: 'newFile', label: '新規作成', hint: 'Word / Excel / PowerPoint などを作成' },
  { id: 'organize', label: '一括整理', hint: 'フォルダを作ってまとめて移動' }
]

/** 「Ctrl+G」のような表記 (Mac では Ctrl の代わりに ⌘ も使える) */
export const DEFAULT_SHORTCUTS: Record<ActionId, string> = {
  ai: 'Ctrl+J',
  git: 'Ctrl+G',
  pdf: 'Ctrl+P',
  project: 'Ctrl+Shift+P',
  newFile: 'Ctrl+N',
  organize: 'Ctrl+Shift+O'
}

/** 丸ボタンを開くキー */
export const MENU_SHORTCUT = 'Ctrl+O'

/** ファイル一覧などで使っていて、割り当てられないキー */
export const RESERVED = [
  'Ctrl+C',
  'Ctrl+X',
  'Ctrl+V',
  'Ctrl+A',
  'Ctrl+Z',
  'Ctrl+T',
  'Ctrl+W',
  'Ctrl+L',
  'Ctrl+F',
  'Ctrl+O',
  'Ctrl+Shift+N',
  'Ctrl+Tab',
  'Ctrl+Shift+Tab',
  'Ctrl+D',
  'F2',
  'F5',
  'Delete',
  'Escape',
  'Enter',
  'Backspace'
]

export function parseShortcuts(text: string | null): Record<ActionId, string> {
  const out = { ...DEFAULT_SHORTCUTS }
  try {
    const v = JSON.parse(text ?? '') as Record<string, unknown>
    for (const a of ACTIONS) if (typeof v[a.id] === 'string') out[a.id] = v[a.id] as string
  } catch {
    /* noop */
  }
  return out
}

/** キー入力を「Ctrl+Shift+G」の形にする (修飾キーだけなら null) */
export function comboOf(e: KeyboardEvent | React.KeyboardEvent): string | null {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return null
  const parts: string[] = []
  if (e.ctrlKey || (isMac && e.metaKey)) parts.push('Ctrl')
  if (e.altKey) parts.push('Alt')
  if (e.shiftKey) parts.push('Shift')
  let k = e.key.length === 1 ? e.key.toUpperCase() : e.key
  if (e.code?.startsWith('Key')) k = e.code.slice(3)
  else if (e.code?.startsWith('Digit')) k = e.code.slice(5)
  if (k === ' ') k = 'Space'
  parts.push(k)
  return parts.join('+')
}

/** 表示用 (Mac では Ctrl を ⌘ に) */
export function showCombo(c: string): string {
  return isMac
    ? c
        .replace(/Ctrl\+/g, '⌘')
        .replace(/Shift\+/g, '⇧')
        .replace(/Alt\+/g, '⌥')
    : c
}
