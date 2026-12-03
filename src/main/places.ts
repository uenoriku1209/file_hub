/** ホーム画面に出す場所 (よく使うフォルダとドライブ) */
import { app } from 'electron'
import { existsSync, promises as fs } from 'fs'
import { join } from 'path'
import type { Place } from '../shared/types'

const FOLDERS: [Parameters<typeof app.getPath>[0], string][] = [
  ['desktop', 'デスクトップ'],
  ['documents', 'ドキュメント'],
  ['downloads', 'ダウンロード'],
  ['pictures', 'ピクチャ'],
  ['music', 'ミュージック'],
  ['videos', 'ビデオ'],
  ['home', 'ホーム']
]

async function space(p: string): Promise<{ free?: number; total?: number }> {
  try {
    const s = await fs.statfs(p)
    return { free: s.bavail * s.bsize, total: s.blocks * s.bsize }
  } catch {
    return {}
  }
}

async function drives(): Promise<Place[]> {
  const out: Place[] = []
  if (process.platform === 'win32') {
    // A: B: はフロッピー用なので見ない (応答が遅いことがある)
    const letters = 'CDEFGHIJKLMNOPQRSTUVWXYZ'.split('')
    const found = await Promise.all(
      letters.map(async (l) => {
        const p = `${l}:\\`
        try {
          await fs.access(p)
          return p
        } catch {
          return null
        }
      })
    )
    for (const p of found)
      if (p) out.push({ kind: 'drive', name: p.slice(0, 2), path: p, ...(await space(p)) })
    return out
  }
  out.push({
    kind: 'drive',
    name: process.platform === 'darwin' ? 'Macintosh HD' : '/',
    path: '/',
    ...(await space('/'))
  })
  const mounts =
    process.platform === 'darwin'
      ? ['/Volumes']
      : [`/media/${process.env.USER ?? ''}`, '/mnt', `/run/media/${process.env.USER ?? ''}`]
  for (const m of mounts) {
    let names: string[]
    try {
      names = await fs.readdir(m)
    } catch {
      continue
    }
    for (const n of names) {
      const p = join(m, n)
      // macOS の起動ディスクは /Volumes にも出るので除く
      if (process.platform === 'darwin' && n === 'Macintosh HD') continue
      out.push({ kind: 'drive', name: n, path: p, ...(await space(p)) })
    }
  }
  return out
}

export async function listPlaces(): Promise<Place[]> {
  const folders: Place[] = []
  for (const [key, name] of FOLDERS) {
    try {
      const p = app.getPath(key)
      if (existsSync(p)) folders.push({ kind: 'folder', id: key, name, path: p })
    } catch {
      /* その OS にない場所 */
    }
  }
  return [...folders, ...(await drives())]
}
