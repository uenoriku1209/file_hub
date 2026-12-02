/** 開いているフォルダの変更を監視して、レンダラーに知らせる (一覧の自動更新用) */
import { watch, type FSWatcher } from 'fs'
import type { WebContents } from 'electron'

interface Entry {
  watcher: FSWatcher
  timer: NodeJS.Timeout | null
}

const watchers = new Map<string, Entry>()
const hooked = new Set<number>()

function key(sender: WebContents, id: string): string {
  return `${sender.id}:${id}`
}

export function unwatchDir(sender: WebContents, id: string): void {
  const k = key(sender, id)
  const w = watchers.get(k)
  if (!w) return
  if (w.timer) clearTimeout(w.timer)
  w.watcher.close()
  watchers.delete(k)
}

/** dir を監視する (同じ id の監視は置き換える)。変更があると 'fs:changed' (id) を送る */
export function watchDir(sender: WebContents, id: string, dir: string, recursive: boolean): void {
  unwatchDir(sender, id)
  const k = key(sender, id)
  let watcher: FSWatcher
  try {
    // recursive は Windows / macOS で使える (Linux は Node 20 以降)
    watcher = watch(dir, { recursive, persistent: false })
  } catch {
    return
  }
  const entry: Entry = { watcher, timer: null }
  watcher.on('change', (_type, name) => {
    // 一時ファイル (Office のロックファイルなど) は無視する
    const n = String(name ?? '')
    if (/(^|[\\/])~\$/.test(n) || n.endsWith('.tmp') || /(^|[\\/])\.git([\\/]|$)/.test(n)) return
    if (entry.timer) clearTimeout(entry.timer)
    entry.timer = setTimeout(() => {
      entry.timer = null
      if (!sender.isDestroyed()) sender.send('fs:changed', id)
    }, 250)
  })
  watcher.on('error', () => unwatchDir(sender, id))
  watchers.set(k, entry)
  if (!hooked.has(sender.id)) {
    hooked.add(sender.id)
    const sid = sender.id
    sender.once('destroyed', () => {
      hooked.delete(sid)
      for (const [k2, w] of watchers) {
        if (!k2.startsWith(`${sid}:`)) continue
        if (w.timer) clearTimeout(w.timer)
        w.watcher.close()
        watchers.delete(k2)
      }
    })
  }
}
