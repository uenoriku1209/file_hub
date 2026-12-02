/** ファイル操作の「元に戻す」(Ctrl+Z) の履歴。Office / Code の画面で共通 */

export interface UndoEntry {
  /** 例: 「名前の変更」 */
  label: string
  undo: () => Promise<void>
}

const stack: UndoEntry[] = []
const MAX = 50

export function pushUndo(e: UndoEntry): void {
  stack.push(e)
  if (stack.length > MAX) stack.shift()
}

/** 最後の操作を元に戻して、その名前を返す (なければ null) */
export async function popUndo(): Promise<string | null> {
  const e = stack.pop()
  if (!e) return null
  await e.undo()
  return e.label
}

export function canUndo(): boolean {
  return stack.length > 0
}
