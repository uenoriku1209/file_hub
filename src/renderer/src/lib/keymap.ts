/**
 * キー操作の一覧と、その割り当て (コマンド画面で変えられる)。
 * 丸ボタンの機能 (ACTIONS) と、ファイル操作・タブ・移動のコマンドをまとめて扱う
 */
import { useSyncExternalStore } from 'react'
import { store } from './store'
import { isMac } from './platform'
import { ACTIONS, DEFAULT_SHORTCUTS, parseShortcuts, type ActionId } from './shortcuts'

export type CommandId =
  | 'menu'
  | 'newTab'
  | 'dupTab'
  | 'closeTab'
  | 'nextTab'
  | 'prevTab'
  | 'home'
  | 'back'
  | 'forward'
  | 'up'
  | 'address'
  | 'find'
  | 'favorite'
  | 'selectAll'
  | 'copy'
  | 'cut'
  | 'paste'
  | 'duplicate'
  | 'undo'
  | 'rename'
  | 'trash'
  | 'newFolder'
  | 'refresh'

export type CommandGroup = 'tab' | 'move' | 'edit' | 'app'

export const COMMAND_GROUPS: { id: CommandGroup; label: string }[] = [
  { id: 'app', label: '丸ボタン' },
  { id: 'tab', label: 'タブ' },
  { id: 'move', label: '移動・検索' },
  { id: 'edit', label: 'ファイル操作' }
]

export const COMMANDS: { id: CommandId; label: string; group: CommandGroup; hint?: string }[] = [
  {
    id: 'menu',
    label: '丸ボタンを開く',
    group: 'app',
    hint: '開いている間は各機能の最後の文字キーだけでも選べます'
  },
  { id: 'newTab', label: '新しいタブ (ホーム)', group: 'tab' },
  { id: 'dupTab', label: '今のタブを複製', group: 'tab' },
  { id: 'closeTab', label: 'タブを閉じる', group: 'tab' },
  { id: 'nextTab', label: '次のタブ', group: 'tab' },
  { id: 'prevTab', label: '前のタブ', group: 'tab' },
  { id: 'home', label: 'ホームを開く', group: 'move' },
  { id: 'back', label: '戻る', group: 'move', hint: 'マウスの戻るボタン・Backspace でも戻れます' },
  { id: 'forward', label: '進む', group: 'move' },
  { id: 'up', label: '上のフォルダ', group: 'move' },
  { id: 'address', label: 'パスを入力して移動', group: 'move' },
  { id: 'find', label: 'ファイル名で検索', group: 'move' },
  { id: 'favorite', label: '今のフォルダを ★ に追加 / 解除', group: 'move' },
  { id: 'selectAll', label: 'すべて選択', group: 'edit' },
  { id: 'copy', label: 'コピー', group: 'edit', hint: 'エクスプローラーとも共通' },
  { id: 'cut', label: '切り取り', group: 'edit' },
  { id: 'paste', label: '貼り付け', group: 'edit' },
  { id: 'duplicate', label: '複製', group: 'edit' },
  { id: 'undo', label: '元に戻す', group: 'edit', hint: '名前の変更・移動・コピー・フォルダ作成' },
  { id: 'rename', label: '名前の変更', group: 'edit' },
  { id: 'trash', label: 'ごみ箱へ', group: 'edit' },
  { id: 'newFolder', label: '新しいフォルダ', group: 'edit' },
  { id: 'refresh', label: '読み直し', group: 'edit', hint: '普段は自動で更新されます' }
]

export const DEFAULT_COMMAND_KEYS: Record<CommandId, string> = {
  menu: 'Ctrl+O',
  newTab: 'Ctrl+T',
  dupTab: 'Ctrl+Shift+T',
  closeTab: 'Ctrl+W',
  nextTab: 'Ctrl+Tab',
  prevTab: 'Ctrl+Shift+Tab',
  home: 'Alt+Home',
  back: 'Alt+ArrowLeft',
  forward: 'Alt+ArrowRight',
  up: 'Alt+ArrowUp',
  address: 'Ctrl+L',
  find: 'Ctrl+F',
  favorite: 'Ctrl+B',
  selectAll: 'Ctrl+A',
  copy: 'Ctrl+C',
  cut: 'Ctrl+X',
  paste: 'Ctrl+V',
  duplicate: 'Ctrl+D',
  undo: 'Ctrl+Z',
  rename: 'F2',
  trash: isMac ? 'Ctrl+Backspace' : 'Delete',
  newFolder: 'Ctrl+Shift+N',
  refresh: 'F5'
}

/** 変えられないキー (一覧に表示だけする) */
export const FIXED_KEYS: [string, string][] = [
  ['Enter', '選んだファイル・フォルダを開く'],
  ['ArrowUp / ArrowDown', '選択を移動（Shift で範囲を広げる）'],
  ['Ctrl / Shift + クリック', '複数選択'],
  ['Backspace', '戻る'],
  ['Escape', '選択を解除・画面を閉じる']
]
const FIXED_COMBOS = [
  'Enter',
  'Escape',
  'ArrowUp',
  'ArrowDown',
  'Shift+ArrowUp',
  'Shift+ArrowDown',
  'Backspace'
]

export interface KeyMap {
  commands: Record<CommandId, string>
  actions: Record<ActionId, string>
}

function load(): KeyMap {
  const commands = { ...DEFAULT_COMMAND_KEYS }
  try {
    const v = JSON.parse(store.get('keymap') ?? '') as Record<string, unknown>
    for (const c of COMMANDS) if (typeof v[c.id] === 'string') commands[c.id] = v[c.id] as string
  } catch {
    /* noop */
  }
  return { commands, actions: parseShortcuts(store.get('shortcuts')) }
}

let state = load()
const listeners = new Set<() => void>()
function set(next: KeyMap): void {
  state = next
  store.set('keymap', JSON.stringify(next.commands))
  store.set('shortcuts', JSON.stringify(next.actions))
  listeners.forEach((l) => l())
}

export function useKeyMap(): KeyMap {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state
  )
}
export const getKeyMap = (): KeyMap => state

export function setCommandKey(id: CommandId, combo: string): void {
  set({ ...state, commands: { ...state.commands, [id]: combo } })
}
export function setActionKey(id: ActionId, combo: string): void {
  set({ ...state, actions: { ...state.actions, [id]: combo } })
}
export function resetKeys(): void {
  set({ commands: { ...DEFAULT_COMMAND_KEYS }, actions: { ...DEFAULT_SHORTCUTS } })
}
export function isDefaultKeys(k: KeyMap): boolean {
  return (
    COMMANDS.every((c) => k.commands[c.id] === DEFAULT_COMMAND_KEYS[c.id]) &&
    ACTIONS.every((a) => k.actions[a.id] === DEFAULT_SHORTCUTS[a.id])
  )
}

/** 単独で割り当ててよいキー (文字入力の邪魔にならないもの) */
const BARE_OK = /^(F\d{1,2}|Delete|Insert|Home|End|PageUp|PageDown)$/

/** 割り当てられるか。だめならその理由 */
export function keyProblem(
  k: KeyMap,
  combo: string,
  self: { kind: 'command'; id: CommandId } | { kind: 'action'; id: ActionId }
): string | null {
  const mods = /(^|\+)(Ctrl|Alt)\+/.test(combo)
  const bare = combo.replace(/^Shift\+/, '')
  if (!mods && !BARE_OK.test(bare))
    return 'Ctrl / Alt と組み合わせてください（F キー・Delete などは単独でも可）'
  if (FIXED_COMBOS.includes(combo)) return 'このキーは変えられない操作で使っています'
  const cmd = COMMANDS.find(
    (c) => k.commands[c.id] === combo && !(self.kind === 'command' && self.id === c.id)
  )
  if (cmd) return `「${cmd.label}」で使っています`
  const act = ACTIONS.find(
    (a) => k.actions[a.id] === combo && !(self.kind === 'action' && self.id === a.id)
  )
  if (act) return `「${act.label}」で使っています`
  return null
}
