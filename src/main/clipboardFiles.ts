/**
 * OS のクリップボードにある「ファイル」を読み書きする。
 * エクスプローラー / Finder でコピーしたファイルを File Hub に貼り付けたり、
 * File Hub でコピーしたファイルをエクスプローラーに貼り付けたりできるようにする。
 */
import { clipboard, ClipboardItem } from 'electron'
import { execFile } from 'child_process'
import { fileURLToPath, pathToFileURL } from 'url'

export interface ClipboardFiles {
  paths: string[]
  /** 切り取り (貼り付けたら移動) */
  cut: boolean
}

/** PowerShell を STA で実行する (Windows のクリップボード API は STA が必要) */
function powershell(script: string, env: Record<string, string> = {}): Promise<string> {
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  return new Promise((res, rej) =>
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', encoded],
      { windowsHide: true, timeout: 15000, env: { ...process.env, ...env } },
      (err, stdout, stderr) => (err ? rej(new Error(String(stderr || err.message))) : res(stdout))
    )
  )
}

const WIN_READ = `
Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$files = @([Windows.Forms.Clipboard]::GetFileDropList())
$effect = 0
$d = [Windows.Forms.Clipboard]::GetDataObject()
if ($d -ne $null) {
  $s = $d.GetData('Preferred DropEffect')
  if ($s -ne $null) { $b = New-Object byte[] 4; [void]$s.Read($b, 0, 4); $effect = [BitConverter]::ToInt32($b, 0) }
}
ConvertTo-Json -Compress @{ files = $files; effect = $effect }
`

const WIN_WRITE = `
Add-Type -AssemblyName System.Windows.Forms
$paths = $env:FILEHUB_CLIP | ConvertFrom-Json
$col = New-Object System.Collections.Specialized.StringCollection
foreach ($p in $paths) { [void]$col.Add($p) }
$d = New-Object Windows.Forms.DataObject
$d.SetFileDropList($col)
$effect = [int]$env:FILEHUB_EFFECT
$ms = New-Object IO.MemoryStream(,[BitConverter]::GetBytes($effect))
$d.SetData('Preferred DropEffect', $ms)
[Windows.Forms.Clipboard]::SetDataObject($d, $true)
`

/** OS 固有の形式 (Electron の ClipboardItem で raw の形式を読み書きする) */
const raw = (format: string): string => `electron application/osclipboard;format="${format}"`

async function readRaw(format: string): Promise<string> {
  try {
    for (const item of await clipboard.read()) {
      if (!item.types.includes(raw(format))) continue
      const v = await item.getType(raw(format))
      return v instanceof Blob ? await v.text() : ''
    }
  } catch {
    /* noop */
  }
  return ''
}

async function writeRaw(format: string, text: string): Promise<void> {
  await clipboard.write([new ClipboardItem({ [raw(format)]: new Blob([text]) })])
}

function parsePlist(xml: string): string[] {
  return [...xml.matchAll(/<string>([^<]*)<\/string>/g)].map((m) =>
    m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  )
}

function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export async function readClipboardFiles(): Promise<ClipboardFiles> {
  if (process.platform === 'win32') {
    const out = (await powershell(WIN_READ)).trim()
    if (!out) return { paths: [], cut: false }
    const v = JSON.parse(out) as { files: string[] | string | null; effect: number }
    const paths = v.files == null ? [] : Array.isArray(v.files) ? v.files : [v.files]
    // DROPEFFECT_MOVE = 2
    return { paths: paths.filter(Boolean), cut: (v.effect & 2) === 2 && (v.effect & 1) === 0 }
  }
  if (process.platform === 'darwin') {
    const plist = await readRaw('NSFilenamesPboardType')
    if (plist) return { paths: parsePlist(plist), cut: false }
    const url = (await readRaw('public.file-url')).trim()
    return { paths: url ? [fileURLToPath(url)] : [], cut: false }
  }
  // Linux (GNOME / KDE)
  const gnome = await readRaw('x-special/gnome-copied-files')
  if (gnome) {
    const [mode, ...urls] = gnome.split(/\r?\n/).filter(Boolean)
    return {
      paths: urls.filter((u) => u.startsWith('file://')).map((u) => fileURLToPath(u)),
      cut: mode === 'cut'
    }
  }
  const list = await readRaw('text/uri-list')
  return {
    paths: list
      .split(/\r?\n/)
      .filter((u) => u.startsWith('file://'))
      .map((u) => fileURLToPath(u)),
    cut: false
  }
}

export async function writeClipboardFiles(paths: string[], cut: boolean): Promise<void> {
  if (paths.length === 0) return
  if (process.platform === 'win32') {
    // DROPEFFECT_COPY = 1 (コピーのときは COPY|LINK = 5 にするのがエクスプローラー流)
    await powershell(WIN_WRITE, {
      FILEHUB_CLIP: JSON.stringify(paths),
      FILEHUB_EFFECT: String(cut ? 2 : 5)
    })
    return
  }
  if (process.platform === 'darwin') {
    const plist =
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n' +
      `<plist version="1.0"><array>${paths.map((p) => `<string>${escapeXml(p)}</string>`).join('')}</array></plist>`
    await writeRaw('NSFilenamesPboardType', plist)
    return
  }
  const urls = paths.map((p) => pathToFileURL(p).href)
  await writeRaw('x-special/gnome-copied-files', [cut ? 'cut' : 'copy', ...urls].join('\n'))
}
