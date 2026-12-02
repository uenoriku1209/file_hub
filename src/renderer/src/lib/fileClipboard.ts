/** アプリ内のファイルのクリップボード (コピー / 切り取り)。OS のクリップボードにも書き込む */
import { useSyncExternalStore } from 'react'

export interface FileClip {
  paths: string[]
  cut: boolean
}

let clip: FileClip | null = null
const listeners = new Set<() => void>()
const emit = (): void => listeners.forEach((l) => l())

export function setFileClip(c: FileClip | null): void {
  clip = c
  emit()
  if (c) window.api.writeClipboardFiles(c.paths, c.cut).catch(() => {})
}

export function getFileClip(): FileClip | null {
  return clip
}

const samePaths = (a: string[], b: string[]): boolean =>
  a.length === b.length && a.every((p, i) => p.toLowerCase() === b[i].toLowerCase())

/**
 * 貼り付ける内容。OS のクリップボードに別のファイルがあればそちらを優先する
 * (エクスプローラー / Finder でコピーしたもの)
 */
export async function readPasteSource(): Promise<FileClip | null> {
  try {
    const os = await window.api.readClipboardFiles()
    if (os.paths.length) {
      if (clip && samePaths(clip.paths, os.paths)) return clip
      return { paths: os.paths, cut: os.cut }
    }
  } catch {
    /* OS のクリップボードが読めなければアプリ内のものを使う */
  }
  return clip
}

/** 切り取り中のパス (一覧で薄く表示する) */
export function useCutPaths(): Set<string> {
  const c = useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => clip
  )
  return new Set(c?.cut ? c.paths : [])
}
