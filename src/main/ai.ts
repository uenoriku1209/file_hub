/**
 * ローカル AI。文章の取り出し・Embedding の索引・検索・要約・整理の提案を行う。
 * 送り先は既定でこのパソコン (localhost) だけ。ほかのサーバーは設定で明示的に許可したときだけ使う。
 * 索引はこのパソコンの userData/ai-index に保存する。
 */
import { app } from 'electron'
import { createHash } from 'crypto'
import { existsSync, promises as fs } from 'fs'
import { basename, dirname, extname, join, relative, sep } from 'path'
import mammoth from 'mammoth'
import JSZip from 'jszip'
import { scanDir, listDir } from './fileOps'
import { clusterVectors, nameClusters } from './aiCluster'
import {
  DEFAULT_AI_SETTINGS,
  type AiIndexStatus,
  type AiOrganizeGroup,
  type AiOrganizeOptions,
  type AiProgress,
  type AiSearchHit,
  type AiSettings
} from '../shared/ai'

type Send = (p: AiProgress) => void

/* ---------------- 設定 ---------------- */

const settingsPath = (): string => join(app.getPath('userData'), 'ai-settings.json')

export async function loadAiSettings(): Promise<AiSettings> {
  try {
    const v = JSON.parse(await fs.readFile(settingsPath(), 'utf8')) as Partial<AiSettings>
    return { ...DEFAULT_AI_SETTINGS, ...v }
  } catch {
    return { ...DEFAULT_AI_SETTINGS }
  }
}

export async function saveAiSettings(s: AiSettings): Promise<AiSettings> {
  const clean: AiSettings = { ...DEFAULT_AI_SETTINGS, ...s, endpoint: s.endpoint.trim() }
  await fs.writeFile(settingsPath(), JSON.stringify(clean, null, 2), 'utf8')
  return clean
}

function isLocalHost(url: string): boolean {
  try {
    const h = new URL(url).hostname.replace(/^\[|\]$/g, '')
    return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.localhost')
  } catch {
    return false
  }
}

async function settings(): Promise<AiSettings> {
  const s = await loadAiSettings()
  if (!/^https?:\/\//.test(s.endpoint)) throw new Error('AI の接続先 (URL) を設定してください')
  if (!isLocalHost(s.endpoint) && !s.allowRemote)
    throw new Error(
      'AI の接続先がこのパソコンではありません。ファイルの内容が外に送られるのを防ぐため止めました（設定で許可できます）'
    )
  return s
}

/** OpenAI 互換の URL (末尾の /v1 の有無をそろえる) */
function openaiUrl(s: AiSettings, path: string): string {
  const base = s.endpoint.replace(/\/+$/, '')
  return (/\/v1$/.test(base) ? base : `${base}/v1`) + path
}

function headers(s: AiSettings): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    ...(s.apiKey ? { Authorization: `Bearer ${s.apiKey}` } : {})
  }
}

async function post<T>(
  url: string,
  s: AiSettings,
  body: unknown,
  signal?: AbortSignal
): Promise<T> {
  let r: Response
  try {
    r = await fetch(url, {
      method: 'POST',
      headers: headers(s),
      body: JSON.stringify(body),
      signal
    })
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e
    throw new Error(`AI サーバーに接続できません (${s.endpoint})。起動しているか確認してください`, {
      cause: e
    })
  }
  if (!r.ok) {
    const t = await r.text().catch(() => '')
    throw new Error(`AI サーバーのエラー (${r.status}): ${t.slice(0, 300)}`)
  }
  return (await r.json()) as T
}

/** 使えるモデルの一覧 (接続の確認も兼ねる) */
export async function listAiModels(s: AiSettings): Promise<string[]> {
  if (!isLocalHost(s.endpoint) && !s.allowRemote)
    throw new Error(
      'このパソコン以外の接続先です。使う場合は「外部への送信を許可」をオンにしてください'
    )
  const url =
    s.provider === 'ollama' ? `${s.endpoint.replace(/\/+$/, '')}/api/tags` : openaiUrl(s, '/models')
  let r: Response
  try {
    r = await fetch(url, { headers: headers(s) })
  } catch (e) {
    throw new Error(`接続できません (${s.endpoint})`, { cause: e })
  }
  if (!r.ok) throw new Error(`接続できましたが、エラーが返りました (${r.status})`)
  const v = (await r.json()) as { models?: { name: string }[]; data?: { id: string }[] }
  return (v.models?.map((m) => m.name) ?? v.data?.map((m) => m.id) ?? []).sort()
}

/* ---------------- Embedding ---------------- */

function prefix(model: string, kind: 'query' | 'doc'): string {
  const m = model.toLowerCase()
  if (m.includes('nomic')) return kind === 'query' ? 'search_query: ' : 'search_document: '
  if (m.includes('e5')) return kind === 'query' ? 'query: ' : 'passage: '
  // Qwen3-Embedding: 検索文にだけ指示を付ける
  if (m.includes('qwen3-embedding') || m.includes('qwen3_embedding'))
    return kind === 'query'
      ? 'Instruct: Given a search query, retrieve relevant files that match the query\nQuery: '
      : ''
  // EmbeddingGemma: 検索文と文書で決まった前置きを付ける
  if (m.includes('embeddinggemma'))
    return kind === 'query' ? 'task: search result | query: ' : 'title: none | text: '
  return ''
}

async function embed(
  s: AiSettings,
  texts: string[],
  kind: 'query' | 'doc',
  signal?: AbortSignal
): Promise<number[][]> {
  const input = texts.map((t) => prefix(s.embedModel, kind) + t)
  if (s.provider === 'ollama') {
    const v = await post<{ embeddings: number[][] }>(
      `${s.endpoint.replace(/\/+$/, '')}/api/embed`,
      s,
      { model: s.embedModel, input },
      signal
    )
    return v.embeddings
  }
  const v = await post<{ data: { embedding: number[]; index: number }[] }>(
    openaiUrl(s, '/embeddings'),
    s,
    { model: s.embedModel, input },
    signal
  )
  return v.data.sort((a, b) => a.index - b.index).map((d) => d.embedding)
}

function normalize(v: number[]): Float32Array {
  const f = Float32Array.from(v)
  let n = 0
  for (const x of f) n += x * x
  n = Math.sqrt(n) || 1
  for (let i = 0; i < f.length; i++) f[i] /= n
  return f
}

const toB64 = (f: Float32Array): string =>
  Buffer.from(f.buffer, f.byteOffset, f.byteLength).toString('base64')
function fromB64(s: string): Float32Array {
  const b = Buffer.from(s, 'base64')
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
}

/* ---------------- 文章の取り出し ---------------- */

const TEXT_EXTS = new Set(
  (
    'txt md markdown csv tsv log json jsonc yaml yml toml ini cfg conf xml html htm css scss ' +
    'js mjs cjs ts tsx jsx py c cc cpp h hpp cs java kt go rs rb php sh bash ps1 bat sql r ' +
    'tex bib rst org vue svelte lua swift dart m'
  ).split(' ')
)
const DOC_EXTS = new Set(['docx', 'xlsx', 'pptx', 'pdf', 'ipynb'])

export function isIndexable(name: string): boolean {
  const ext = extname(name).slice(1).toLowerCase()
  return TEXT_EXTS.has(ext) || DOC_EXTS.has(ext)
}

function decode(buf: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^\uFEFF/, '')
  } catch {
    return new TextDecoder('shift_jis').decode(buf)
  }
}

function stripXml(xml: string): string {
  return xml
    .replace(/<\/a:p>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
}

type PdfLib = {
  getDocument: (o: unknown) => {
    promise: Promise<{
      numPages: number
      getPage: (
        n: number
      ) => Promise<{ getTextContent: () => Promise<{ items: { str?: string }[] }> }>
      destroy: () => Promise<void>
    }>
  }
}
let pdfLib: PdfLib | null = null

/** ファイルの文章を取り出す (max 文字まで) */
export async function extractText(p: string, max = 60000): Promise<string> {
  const ext = extname(p).slice(1).toLowerCase()
  const st = await fs.stat(p)
  if (ext === 'docx') {
    const r = await mammoth.extractRawText({ path: p })
    return r.value.slice(0, max)
  }
  if (ext === 'pptx' || ext === 'xlsx') {
    if (st.size > 50 * 1024 * 1024) return ''
    const zip = await JSZip.loadAsync(await fs.readFile(p))
    const parts: string[] = []
    if (ext === 'pptx') {
      const slides = Object.keys(zip.files)
        .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
        .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]))
      for (const n of slides) parts.push(stripXml(await zip.file(n)!.async('string')))
    } else {
      const shared = zip.file('xl/sharedStrings.xml')
      if (shared)
        parts.push(
          [...(await shared.async('string')).matchAll(/<t[^>]*>([^<]*)<\/t>/g)]
            .map((m) => m[1])
            .join('\n')
        )
    }
    return parts.join('\n').slice(0, max)
  }
  if (ext === 'pdf') {
    if (st.size > 80 * 1024 * 1024) return ''
    if (!pdfLib) pdfLib = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfLib
    const doc = await pdfLib.getDocument({
      data: new Uint8Array(await fs.readFile(p)),
      isEvalSupported: false,
      disableFontFace: true,
      useSystemFonts: false,
      verbosity: 0
    }).promise
    let out = ''
    try {
      for (let i = 1; i <= doc.numPages && out.length < max; i++) {
        const page = await doc.getPage(i)
        const tc = await page.getTextContent()
        out += tc.items.map((it) => it.str ?? '').join(' ') + '\n'
      }
    } finally {
      await doc.destroy().catch(() => {})
    }
    return out.slice(0, max)
  }
  if (st.size > 8 * 1024 * 1024) return ''
  const buf = await fs.readFile(p)
  if (buf.subarray(0, 8000).includes(0)) return ''
  const text = decode(buf)
  if (ext === 'ipynb') {
    try {
      const nb = JSON.parse(text) as { cells?: { source?: string[] | string }[] }
      return (nb.cells ?? [])
        .map((c) => (Array.isArray(c.source) ? c.source.join('') : (c.source ?? '')))
        .join('\n\n')
        .slice(0, max)
    } catch {
      return text.slice(0, max)
    }
  }
  return text.slice(0, max)
}

function chunk(text: string, size = 800, overlap = 120, maxChunks = 60): string[] {
  const t = text
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (!t) return []
  const out: string[] = []
  for (let i = 0; i < t.length && out.length < maxChunks; i += size - overlap)
    out.push(t.slice(i, i + size))
  return out
}

/* ---------------- 索引 ---------------- */

interface IndexFile {
  mtime: number
  size: number
  chunks: { text: string; vec: string }[]
}
interface Index {
  version: 1
  root: string
  model: string
  updatedAt: number | null
  files: Record<string, IndexFile>
  /** フォルダ (名前と中身の一覧) の Embedding。sig が変わったら作り直す */
  dirs?: Record<string, { sig: string; vec: string }>
}

const cache = new Map<string, Index>()
const indexDir = (): string => join(app.getPath('userData'), 'ai-index')
const indexPath = (root: string): string =>
  join(indexDir(), createHash('sha1').update(root.toLowerCase()).digest('hex') + '.json')

async function loadIndex(root: string, model: string): Promise<Index> {
  const c = cache.get(root)
  if (c && c.model === model) return c
  let idx: Index = { version: 1, root, model, updatedAt: null, files: {} }
  try {
    const v = JSON.parse(await fs.readFile(indexPath(root), 'utf8')) as Index
    if (v.version === 1 && v.model === model) idx = v
  } catch {
    /* まだない */
  }
  cache.set(root, idx)
  return idx
}

async function saveIndex(idx: Index): Promise<void> {
  await fs.mkdir(indexDir(), { recursive: true })
  await fs.writeFile(indexPath(idx.root), JSON.stringify(idx), 'utf8')
}

export async function indexStatus(root: string): Promise<AiIndexStatus> {
  const s = await loadAiSettings()
  const idx = await loadIndex(root, s.embedModel)
  const files = Object.values(idx.files)
  return {
    root,
    files: files.length,
    chunks: files.reduce((n, f) => n + f.chunks.length, 0),
    model: s.embedModel,
    updatedAt: idx.updatedAt
  }
}

const jobs = new Map<string, AbortController>()
export function cancelAiJob(job: string): void {
  jobs.get(job)?.abort()
}

/** root 以下の文章を Embedding にして保存する (変わっていないファイルは飛ばす) */
export async function buildIndex(root: string, job: string, send: Send): Promise<AiIndexStatus> {
  const s = await settings()
  const ac = new AbortController()
  jobs.set(job, ac)
  try {
    const idx = await loadIndex(root, s.embedModel)
    const { entries } = await scanDir(root, 20000, 12)
    const targets = entries.filter((e) => isIndexable(e.name))
    const alive = new Set(targets.map((t) => t.path))
    for (const p of Object.keys(idx.files)) if (!alive.has(p)) delete idx.files[p]
    const todo = targets.filter((t) => {
      const f = idx.files[t.path]
      return !f || f.mtime !== t.mtime || f.size !== t.size
    })
    let done = 0
    let sinceSave = 0
    for (const t of todo) {
      if (ac.signal.aborted) break
      send({ job, done, total: todo.length, current: t.name })
      let text = ''
      try {
        text = await extractText(t.path)
      } catch {
        /* 読めないファイルは空として記録 */
      }
      const parts = chunk(text).map((c) => `ファイル名: ${t.name}\n${c}`)
      if (parts.length === 0) parts.push(`ファイル名: ${t.name}`)
      const chunks: IndexFile['chunks'] = []
      for (let i = 0; i < parts.length; i += 16) {
        const batch = parts.slice(i, i + 16)
        const vecs = await embed(s, batch, 'doc', ac.signal)
        batch.forEach((txt, k) => chunks.push({ text: txt, vec: toB64(normalize(vecs[k])) }))
      }
      idx.files[t.path] = { mtime: t.mtime, size: t.size, chunks }
      done++
      if (++sinceSave >= 25) {
        sinceSave = 0
        idx.updatedAt = Date.now()
        await saveIndex(idx)
      }
    }
    if (!ac.signal.aborted) await indexDirs(s, idx, root, entries, job, send, ac.signal)
    send({ job, done, total: todo.length })
    idx.updatedAt = Date.now()
    await saveIndex(idx)
    return indexStatus(root)
  } finally {
    jobs.delete(job)
  }
}

const trimDir = (d: string): string => d.replace(/[\\/]+$/, '')

/** d から root の手前までの親フォルダ (d 自身を含む) */
function ancestors(d: string, root: string): string[] {
  const out: string[] = []
  const r = trimDir(root)
  while (d.length > r.length && d.startsWith(r)) {
    out.push(d)
    const up = dirname(d)
    if (up === d) break
    d = up
  }
  return out
}

/** フォルダごとに「フォルダ名 + 中のファイル名」を Embedding にする (フォルダの検索用) */
async function indexDirs(
  s: AiSettings,
  idx: Index,
  root: string,
  entries: { path: string; name: string }[],
  job: string,
  send: Send,
  signal: AbortSignal
): Promise<void> {
  const children = new Map<string, Set<string>>()
  for (const e of entries) {
    let child = e.name
    for (const d of ancestors(dirname(e.path), root)) {
      let set = children.get(d)
      if (!set) children.set(d, (set = new Set()))
      set.add(child)
      child = basename(d) + '/'
    }
  }
  const dirs = [...children.keys()].slice(0, 3000)
  const texts = dirs.map((d) => {
    const names = [...children.get(d)!].slice(0, 40).join('、')
    return `フォルダ: ${relative(root, d).split(sep).join('/')}\n中のファイル: ${names}`
  })
  const sigs = texts.map((t) => createHash('sha1').update(t).digest('hex').slice(0, 16))
  const old = idx.dirs ?? {}
  const next: NonNullable<Index['dirs']> = {}
  const todo: number[] = []
  dirs.forEach((d, i) => {
    if (old[d]?.sig === sigs[i]) next[d] = old[d]
    else todo.push(i)
  })
  for (let i = 0; i < todo.length; i += 16) {
    if (signal.aborted) return
    send({ job, done: i, total: todo.length, current: 'フォルダの索引' })
    const batch = todo.slice(i, i + 16)
    const vecs = await embed(
      s,
      batch.map((k) => texts[k]),
      'doc',
      signal
    )
    batch.forEach((k, j) => (next[dirs[k]] = { sig: sigs[k], vec: toB64(normalize(vecs[j])) }))
  }
  idx.dirs = next
}

function dotOf(a: Float32Array, b: Float32Array): number {
  let d = 0
  for (let i = 0; i < a.length; i++) d += a[i] * b[i]
  return d
}

/** 言葉に関係するファイルを探す (意味の近さ + ファイル名の一致) */
export async function aiSearch(root: string, query: string, limit = 20): Promise<AiSearchHit[]> {
  const s = await settings()
  const idx = await loadIndex(root, s.embedModel)
  if (Object.keys(idx.files).length === 0) throw new Error('先に「索引を作成」を実行してください')
  const q = normalize((await embed(s, [query], 'query'))[0])
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const files = scoreFiles(idx, q, words)
  return [...searchDirs(idx, root, q, words, files), ...files.slice(0, limit)]
}

/** 作ってあるすべての索引から探す (ホーム画面用) */
export async function aiSearchAll(query: string, limit = 20): Promise<AiSearchHit[]> {
  const s = await settings()
  let names: string[] = []
  try {
    names = (await fs.readdir(indexDir())).filter((n) => n.endsWith('.json'))
  } catch {
    /* まだない */
  }
  const roots: string[] = []
  for (const n of names) {
    try {
      // 先頭だけ読んで root とモデルを確かめる
      const head = (await fs.readFile(join(indexDir(), n), 'utf8')).slice(0, 2000)
      const root = /"root":"((?:[^"\\]|\\.)*)"/.exec(head)?.[1]
      const model = /"model":"((?:[^"\\]|\\.)*)"/.exec(head)?.[1]
      if (root && model && JSON.parse(`"${model}"`) === s.embedModel)
        roots.push(JSON.parse(`"${root}"`))
    } catch {
      /* 壊れた索引は飛ばす */
    }
  }
  const live = roots.filter((r) => existsSync(r))
  if (!live.length)
    throw new Error('索引がありません。フォルダを開いて AI 画面の「索引を作成」を実行してください')
  const q = normalize((await embed(s, [query], 'query'))[0])
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const files: AiSearchHit[] = []
  const dirs: AiSearchHit[] = []
  const seen = new Set<string>()
  for (const root of live) {
    const idx = await loadIndex(root, s.embedModel)
    const f = scoreFiles(idx, q, words).filter((h) => !seen.has(h.path.toLowerCase()))
    f.forEach((h) => seen.add(h.path.toLowerCase()))
    files.push(...f)
    dirs.push(...searchDirs(idx, root, q, words, f))
  }
  files.sort((a, b) => b.score - a.score)
  dirs.sort((a, b) => b.score - a.score)
  return [...dirs.slice(0, 6), ...files.slice(0, limit)]
}

function scoreFiles(idx: Index, q: Float32Array, words: string[]): AiSearchHit[] {
  const hits: AiSearchHit[] = []
  for (const [path, f] of Object.entries(idx.files)) {
    let best = -1
    let snippet = ''
    for (const c of f.chunks) {
      const v = fromB64(c.vec)
      if (v.length !== q.length) continue
      let dot = 0
      for (let i = 0; i < v.length; i++) dot += v[i] * q[i]
      if (dot > best) {
        best = dot
        snippet = c.text
      }
    }
    const name = basename(path)
    const lower = name.toLowerCase()
    const bonus = words.some((w) => lower.includes(w)) ? 0.08 : 0
    const textHit = words.some((w) => snippet.toLowerCase().includes(w)) ? 0.04 : 0
    if (best > -1)
      hits.push({
        kind: 'file',
        path,
        name,
        score: best + bonus + textHit,
        snippet: snippet.replace(/^ファイル名: .*\n/, '').slice(0, 220)
      })
  }
  return hits.filter((h) => existsSync(h.path)).sort((a, b) => b.score - a.score)
}

/**
 * 関係するフォルダ。フォルダ名と中身の一覧の近さ、
 * または中に関係の深いファイルが集まっているか で決める
 */
function searchDirs(
  idx: Index,
  root: string,
  q: Float32Array,
  words: string[],
  files: AiSearchHit[],
  limit = 6
): AiSearchHit[] {
  const top = files.slice(0, 50)
  if (!top.length) return []
  const cut = top[0].score - 0.12
  const agg = new Map<string, { scores: number[]; names: string[] }>()
  for (const f of top) {
    if (f.score < cut) continue
    for (const d of ancestors(dirname(f.path), root)) {
      let a = agg.get(d)
      if (!a) agg.set(d, (a = { scores: [], names: [] }))
      a.scores.push(f.score)
      a.names.push(f.name)
    }
  }
  const out: AiSearchHit[] = []
  const all = new Set<string>([...Object.keys(idx.dirs ?? {}), ...agg.keys()])
  for (const d of all) {
    const name = basename(d)
    const lower = name.toLowerCase()
    const nameHit = words.some((w) => lower.includes(w))
    const dv = idx.dirs?.[d]
    let own = -1
    if (dv) {
      const v = fromB64(dv.vec)
      if (v.length === q.length) own = dotOf(v, q) + (nameHit ? 0.08 : 0)
    }
    const a = agg.get(d)
    const count = a?.scores.length ?? 0
    const mean = a
      ? [...a.scores]
          .sort((x, y) => y - x)
          .slice(0, 3)
          .reduce((n, x) => n + x, 0) / Math.min(3, count)
      : -1
    // 関係するファイルが 2 件以上あるか、フォルダそのものが十分に近いときだけ出す
    const strongOwn = own >= top[0].score - 0.04 || nameHit
    if (count < 2 && !strongOwn) continue
    out.push({
      kind: 'dir',
      path: d,
      name,
      score: Math.max(own, mean) + 0.01 * Math.min(count, 5),
      count,
      snippet: a?.names.length
        ? `関係するファイル: ${a.names.slice(0, 5).join('、')}`
        : 'フォルダ名と中身が近い'
    })
  }
  // 親と子が同じファイルで並ぶときは、子 (より絞り込まれた方) だけ残す
  out.sort((x, y) => y.score - x.score || y.path.length - x.path.length)
  const picked: AiSearchHit[] = []
  for (const h of out) {
    if (!existsSync(h.path)) continue
    const dup = picked.some(
      (p) =>
        (p.path.startsWith(h.path + sep) || h.path.startsWith(p.path + sep)) &&
        p.count === h.count &&
        (h.count ?? 0) > 0
    )
    if (!dup) picked.push(h)
    if (picked.length >= limit) break
  }
  return picked
}

/* ---------------- 文章の生成 (要約・整理) ---------------- */

interface Msg {
  role: 'system' | 'user'
  content: string
}

async function chat(
  s: AiSettings,
  messages: Msg[],
  opts: { json?: boolean; onToken?: (t: string) => void; signal?: AbortSignal }
): Promise<string> {
  if (!s.chatModel.trim())
    throw new Error('要約用のモデルが設定されていません（設定 → AI で選べます）')
  const isOllama = s.provider === 'ollama'
  const url = isOllama
    ? `${s.endpoint.replace(/\/+$/, '')}/api/chat`
    : openaiUrl(s, '/chat/completions')
  const body = isOllama
    ? {
        model: s.chatModel,
        messages,
        stream: true,
        ...(opts.json ? { format: 'json' } : {}),
        options: { num_ctx: 8192, temperature: 0.2 }
      }
    : { model: s.chatModel, messages, stream: true, temperature: 0.2 }
  let r: Response
  try {
    r = await fetch(url, {
      method: 'POST',
      headers: headers(s),
      body: JSON.stringify(body),
      signal: opts.signal
    })
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e
    throw new Error(`AI サーバーに接続できません (${s.endpoint})`, { cause: e })
  }
  if (!r.ok || !r.body)
    throw new Error(`AI サーバーのエラー (${r.status}): ${(await r.text()).slice(0, 300)}`)
  const reader = r.body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  let out = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    const lines = buf.split('\n')
    buf = lines.pop() ?? ''
    for (const raw of lines) {
      const line = raw.trim()
      if (!line) continue
      let piece = ''
      try {
        if (isOllama)
          piece = (JSON.parse(line) as { message?: { content?: string } }).message?.content ?? ''
        else if (line.startsWith('data:')) {
          const d = line.slice(5).trim()
          if (d === '[DONE]') continue
          piece =
            (JSON.parse(d) as { choices?: { delta?: { content?: string } }[] }).choices?.[0]?.delta
              ?.content ?? ''
        }
      } catch {
        continue
      }
      if (piece) {
        out += piece
        opts.onToken?.(piece)
      }
    }
  }
  return out
}

/** ファイルを要約する (途中経過を token で送る) */
export async function aiSummarize(paths: string[], job: string, send: Send): Promise<string> {
  const s = await settings()
  const ac = new AbortController()
  jobs.set(job, ac)
  try {
    const per = Math.floor(14000 / Math.max(1, paths.length))
    const docs: string[] = []
    for (const p of paths) {
      const t = (await extractText(p, per).catch(() => '')).trim()
      docs.push(`### ${basename(p)}\n${t || '(文章を取り出せませんでした)'}`)
    }
    return await chat(
      s,
      [
        {
          role: 'system',
          content:
            'あなたは資料の要約を手伝うアシスタントです。日本語で、まず 1〜2 文の概要、続けて重要な点を箇条書き (最大 8 個) で答えてください。資料にないことは書かないでください。'
        },
        { role: 'user', content: `次の資料を要約してください。\n\n${docs.join('\n\n')}` }
      ],
      { signal: ac.signal, onToken: (token) => send({ job, done: 0, total: 1, token }) }
    )
  } finally {
    jobs.delete(job)
  }
}

/** フォルダ内のファイルの分け方を提案する */
export async function aiOrganize(
  dir: string,
  job: string,
  send: Send,
  opts: AiOrganizeOptions = { method: 'embed', granularity: 'normal' }
): Promise<AiOrganizeGroup[]> {
  if (opts.method === 'embed') return organizeByEmbedding(dir, job, send, opts)
  const s = await settings()
  const ac = new AbortController()
  jobs.set(job, ac)
  try {
    const files = (await listDir(dir)).filter((e) => !e.isDir).slice(0, 120)
    if (files.length < 2) throw new Error('整理するファイルが少なすぎます')
    const lines: string[] = []
    let i = 0
    for (const f of files) {
      send({ job, done: i++, total: files.length, current: f.name })
      let hint = ''
      if (isIndexable(f.name) && f.size < 30 * 1024 * 1024)
        hint = (await extractText(f.path, 240).catch(() => '')).replace(/\s+/g, ' ').trim()
      lines.push(`- ${f.name}${hint ? ` : ${hint}` : ''}`)
    }
    const answer = await chat(
      s,
      [
        {
          role: 'system',
          content:
            'あなたはファイル整理のアシスタントです。ファイル名と内容の冒頭から、内容の近いものをフォルダにまとめる案を作ります。' +
            '必ず次の JSON だけを返してください: {"folders":[{"name":"フォルダ名","reason":"短い理由","files":["ファイル名", ...]}]}。' +
            'フォルダ名は短い日本語。どこにも入れないファイルは書かなくてよいです。ファイル名は与えられたものをそのまま使ってください。'
        },
        { role: 'user', content: `フォルダ「${basename(dir)}」のファイル:\n${lines.join('\n')}` }
      ],
      { json: true, signal: ac.signal }
    )
    const m = /\{[\s\S]*\}/.exec(answer)
    if (!m)
      throw new Error('AI の答えを読み取れませんでした。もう一度試すか、モデルを変えてください')
    const v = JSON.parse(m[0]) as {
      folders?: { name?: string; reason?: string; files?: string[] }[]
    }
    const names = new Set(files.map((f) => f.name))
    const used = new Set<string>()
    const groups: AiOrganizeGroup[] = []
    for (const g of v.folders ?? []) {
      const folder = String(g.name ?? '')
        .replace(/[\\/:*?"<>|]/g, '_')
        .trim()
      if (!folder) continue
      const list = (g.files ?? []).filter((f) => names.has(f) && !used.has(f))
      list.forEach((f) => used.add(f))
      if (list.length) groups.push({ folder, reason: String(g.reason ?? ''), files: list })
    }
    return groups
  } finally {
    jobs.delete(job)
  }
}

/**
 * Embedding の近さだけでファイルをまとめる (チャットモデルを使わない)。
 * 索引があればそのベクトルを使い回し、なければ名前と冒頭の文章から作る
 */
async function organizeByEmbedding(
  dir: string,
  job: string,
  send: Send,
  opts: AiOrganizeOptions
): Promise<AiOrganizeGroup[]> {
  const s = await settings()
  const ac = new AbortController()
  jobs.set(job, ac)
  try {
    const files = (await listDir(dir)).filter((e) => !e.isDir).slice(0, 300)
    if (files.length < 3) throw new Error('整理するファイルが少なすぎます (3 件以上必要です)')
    const idx = opts.root ? await loadIndex(opts.root, s.embedModel) : null
    const vecs: (Float32Array | null)[] = files.map(() => null)
    const texts: string[] = files.map(() => '')
    const todo: number[] = []
    for (let i = 0; i < files.length; i++) {
      const f = files[i]
      const hit = idx?.files[f.path]
      if (hit && hit.mtime === f.mtime && hit.size === f.size && hit.chunks.length) {
        // 索引のかたまりの平均を、そのファイルのベクトルにする
        const first = fromB64(hit.chunks[0].vec)
        const sum = new Float32Array(first.length)
        for (const c of hit.chunks) {
          const v = fromB64(c.vec)
          if (v.length === sum.length) for (let k = 0; k < v.length; k++) sum[k] += v[k]
        }
        vecs[i] = normalize(Array.from(sum))
        texts[i] = hit.chunks
          .slice(0, 3)
          .map((c) => c.text.replace(/^ファイル名: .*\n/, ''))
          .join('\n')
          .slice(0, 2000)
      } else todo.push(i)
    }
    for (let n = 0; n < todo.length; n++) {
      if (ac.signal.aborted) throw new Error('中止しました')
      const f = files[todo[n]]
      send({ job, done: n, total: todo.length, current: f.name })
      if (isIndexable(f.name) && f.size < 30 * 1024 * 1024)
        texts[todo[n]] = (await extractText(f.path, 2000).catch(() => '')).trim()
    }
    for (let i = 0; i < todo.length; i += 16) {
      if (ac.signal.aborted) throw new Error('中止しました')
      const batch = todo.slice(i, i + 16)
      send({ job, done: i, total: todo.length, current: 'ベクトルを計算中' })
      const out = await embed(
        s,
        batch.map((k) => `ファイル名: ${files[k].name}\n${texts[k].slice(0, 1200)}`),
        'doc',
        ac.signal
      )
      batch.forEach((k, j) => (vecs[k] = normalize(out[j])))
    }
    const clusters = clusterVectors(vecs as Float32Array[], opts.granularity)
    return nameClusters(
      clusters,
      files.map((f, i) => ({ name: f.name, text: texts[i] }))
    )
  } finally {
    jobs.delete(job)
  }
}

/* ---------------- ワークフロー用 (索引がなくても動く) ---------------- */

interface QuickCache {
  model: string
  files: Record<string, { mtime: number; size: number; vec: string }>
}
const QUICK_MAX = 5000
let quick: QuickCache | null = null
const quickPath = (): string => join(indexDir(), 'quick.json')

async function loadQuick(model: string): Promise<QuickCache> {
  if (quick && quick.model === model) return quick
  quick = { model, files: {} }
  try {
    const v = JSON.parse(await fs.readFile(quickPath(), 'utf8')) as QuickCache
    if (v.model === model && v.files) quick = v
  } catch {
    /* まだない */
  }
  return quick
}

async function saveQuick(q: QuickCache): Promise<void> {
  const keys = Object.keys(q.files)
  // 古いものから捨てる (追加した順に並んでいる)
  for (const k of keys.slice(0, Math.max(0, keys.length - QUICK_MAX))) delete q.files[k]
  await fs.mkdir(indexDir(), { recursive: true })
  await fs.writeFile(quickPath(), JSON.stringify(q), 'utf8')
}

/** 作ってある索引の root 一覧 (今のモデルのもの) */
let rootsMemo: { model: string; at: number; roots: string[] } | null = null
async function indexRoots(model: string): Promise<string[]> {
  if (rootsMemo && rootsMemo.model === model && Date.now() - rootsMemo.at < 60_000)
    return rootsMemo.roots
  const roots: string[] = []
  let names: string[] = []
  try {
    names = (await fs.readdir(indexDir())).filter((n) => n.endsWith('.json') && n !== 'quick.json')
  } catch {
    /* まだない */
  }
  for (const n of names) {
    try {
      const head = (await fs.readFile(join(indexDir(), n), 'utf8')).slice(0, 2000)
      const root = /"root":"((?:[^"\\]|\\.)*)"/.exec(head)?.[1]
      const m = /"model":"((?:[^"\\]|\\.)*)"/.exec(head)?.[1]
      if (root && m && JSON.parse(`"${m}"`) === model) roots.push(JSON.parse(`"${root}"`))
    } catch {
      /* 壊れた索引は飛ばす */
    }
  }
  rootsMemo = { model, at: Date.now(), roots }
  return roots
}

export interface QuickVecResult {
  vecs: Float32Array[]
  /** 索引・前回の結果を使えた件数 */
  reused: number
}

/**
 * ファイルのベクトルを用意する。索引があればそれを使い、なければ
 * 名前と冒頭の文章だけをその場で Embedding にする (前回の結果は quick.json に残す)
 */
export async function fileVectors(
  paths: string[],
  opts: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {}
): Promise<QuickVecResult> {
  const s = await settings()
  const q = await loadQuick(s.embedModel)
  const roots = (await indexRoots(s.embedModel)).map((r) => [r, trimDir(r).toLowerCase() + sep])
  const vecs: (Float32Array | null)[] = paths.map(() => null)
  const todo: { i: number; mtime: number; size: number }[] = []
  let reused = 0
  for (let i = 0; i < paths.length; i++) {
    const p = paths[i]
    const st = await fs.stat(p).catch(() => null)
    if (!st) throw new Error(`${basename(p)} が見つかりません`)
    const mtime = st.mtimeMs
    const size = st.size
    // 1) 索引
    const lower = p.toLowerCase()
    const root = roots
      .filter(([, r]) => lower.startsWith(r))
      .sort((a, b) => b[1].length - a[1].length)[0]
    if (root) {
      const hit = (await loadIndex(root[0], s.embedModel)).files[p]
      if (hit && hit.mtime === mtime && hit.size === size && hit.chunks.length) {
        const first = fromB64(hit.chunks[0].vec)
        const sum = new Float32Array(first.length)
        for (const c of hit.chunks) {
          const v = fromB64(c.vec)
          if (v.length === sum.length) for (let k = 0; k < v.length; k++) sum[k] += v[k]
        }
        vecs[i] = normalize(Array.from(sum))
        reused++
        continue
      }
    }
    // 2) 前回その場で作ったもの
    const c = q.files[p]
    if (c && c.mtime === mtime && c.size === size) {
      vecs[i] = fromB64(c.vec)
      reused++
      continue
    }
    todo.push({ i, mtime, size })
  }
  // 3) その場で作る (名前 + 冒頭 1200 文字)
  for (let n = 0; n < todo.length; n += 16) {
    if (opts.signal?.aborted) throw new Error('中止しました')
    const batch = todo.slice(n, n + 16)
    opts.onProgress?.(n, todo.length)
    const texts: string[] = []
    for (const t of batch) {
      const p = paths[t.i]
      let body = ''
      if (isIndexable(p) && t.size < 30 * 1024 * 1024)
        body = (await extractText(p, 1200).catch(() => '')).replace(/\s+/g, ' ').trim()
      texts.push(`ファイル名: ${basename(p)}\n${body}`)
    }
    const out = await embed(s, texts, 'doc', opts.signal)
    batch.forEach((t, j) => {
      const v = normalize(out[j])
      vecs[t.i] = v
      const p = paths[t.i]
      delete q.files[p] // 追加した順を新しくする
      q.files[p] = { mtime: t.mtime, size: t.size, vec: toB64(v) }
    })
  }
  if (todo.length) await saveQuick(q).catch(() => {})
  return { vecs: vecs as Float32Array[], reused }
}

/** 言葉・説明文のベクトル (query: 探す言葉として / doc: 文書として) */
export async function textVectors(
  texts: string[],
  kind: 'query' | 'doc',
  signal?: AbortSignal
): Promise<Float32Array[]> {
  if (!texts.length) return []
  const s = await settings()
  const out: Float32Array[] = []
  for (let i = 0; i < texts.length; i += 16)
    out.push(...(await embed(s, texts.slice(i, i + 16), kind, signal)).map(normalize))
  return out
}

export const similarity = dotOf

/** ワークフロー用の要約 (まとめて 1 つ / 1 件ずつ) */
export async function summarizeForFlow(
  paths: string[],
  each: boolean,
  signal?: AbortSignal
): Promise<string> {
  const s = await settings()
  const system =
    'あなたは資料の要約を手伝うアシスタントです。日本語で、まず 1〜2 文の概要、続けて重要な点を箇条書き (最大 8 個) で答えてください。資料にないことは書かないでください。'
  const one = async (list: string[]): Promise<string> => {
    const per = Math.floor(14000 / Math.max(1, list.length))
    const docs: string[] = []
    for (const p of list) {
      const t = (await extractText(p, per).catch(() => '')).trim()
      docs.push(`### ${basename(p)}\n${t || '(文章を取り出せませんでした)'}`)
    }
    return (
      await chat(
        s,
        [
          { role: 'system', content: system },
          { role: 'user', content: `次の資料を要約してください。\n\n${docs.join('\n\n')}` }
        ],
        { signal }
      )
    ).trim()
  }
  if (!each) return one(paths)
  const parts: string[] = []
  for (const p of paths) {
    if (signal?.aborted) throw new Error('中止しました')
    parts.push(`## ${basename(p)}\n\n${await one([p])}`)
  }
  return parts.join('\n\n')
}
