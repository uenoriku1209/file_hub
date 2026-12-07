/**
 * ワークフローの実行エンジン。アプリを開いている間だけ動く。
 * 監視フォルダの変化・時刻・手動などのきっかけで、手順を左から順に実行する。
 * 並列ブロックではレーンを同時に進め、承認・ステップ実行では止まって画面からの指示を待つ
 */
import { app, BrowserWindow, shell } from 'electron'
import { isPopup, mainWindow, notify } from './notifier'
import { execFile, spawn } from 'child_process'
import { watch, existsSync, promises as fs, type FSWatcher } from 'fs'
import { homedir } from 'os'
import { basename, dirname, extname, join, relative, resolve, sep } from 'path'
import {
  copyPaths,
  compressPaths,
  extractArchive,
  movePaths,
  renamePath,
  trashPaths,
  uniquePath,
  ARCHIVE_EXTS
} from './fileManage'
import { createFile } from './creators'
import {
  extractText,
  fileVectors,
  isIndexable,
  similarity,
  summarizeForFlow,
  textVectors
} from './ai'
import { convertToPdf } from './pdfConvert'
import { gitAddRemote, gitCommit, gitPull, gitPush, gitStatus } from './git'
import { createProject, packageAction } from './devenv'
import { pdfKindOf } from '../shared/pdf'
import type { DevLog } from '../shared/devenv'
import {
  allSteps,
  condSummary,
  DANGER_STEPS,
  fillTemplate,
  FILE_KINDS,
  isGroup,
  kindOfExt,
  splitLabels,
  STEP_INFO,
  WEEKDAYS,
  withDests,
  withFields,
  REVIEW_STEPS,
  type ReviewItem,
  type CondGroup,
  type CondRule,
  type FileEvent,
  type GateDecision,
  type Recipe,
  type RecipeExport,
  type RunGate,
  type RunOptions,
  type RunStepLog,
  type Step,
  type Trigger,
  type WatchFolder,
  type Workflow,
  type WorkflowExport,
  type WorkflowRun,
  type WorkflowState
} from '../shared/workflow'

/* ---------------- 保存 ---------------- */

interface Saved {
  folders: WatchFolder[]
  workflows: Workflow[]
  recipes: Recipe[]
  /** 最後に動いていた時刻 (起動時の取りこぼし処理に使う) */
  lastActive?: number
}

const dataFile = (): string => join(app.getPath('userData'), 'workflows.json')
const runsFile = (): string => join(app.getPath('userData'), 'workflow-runs.json')
const MAX_RUNS = 300
/** 記録に残すファイルの数 (手順ごと・結果) */
const FILES_IN_LOG = 100

let data: Saved = { folders: [], workflows: [], recipes: [] }
let runs: WorkflowRun[] = []
let started = false

const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : [])

async function loadAll(): Promise<void> {
  try {
    const v = JSON.parse(await fs.readFile(dataFile(), 'utf8')) as Partial<Saved>
    data = {
      folders: arr(v.folders),
      workflows: arr(v.workflows),
      recipes: arr(v.recipes),
      lastActive: typeof v.lastActive === 'number' ? v.lastActive : undefined
    }
  } catch {
    data = { folders: [], workflows: [], recipes: [] }
  }
  try {
    runs = arr(JSON.parse(await fs.readFile(runsFile(), 'utf8')))
    // 前回終了時に動いていた・待っていたものは中断扱い
    for (const r of runs)
      if (r.status === 'running' || r.status === 'waiting') {
        r.status = 'stopped'
        r.gates = []
        r.steps.push({ label: '中断', status: 'error', message: 'アプリが終了しました', ms: 0 })
      }
  } catch {
    runs = []
  }
}

let saveTimer: NodeJS.Timeout | null = null
function saveData(): Promise<void> {
  data.lastActive = Date.now()
  return fs
    .mkdir(app.getPath('userData'), { recursive: true })
    .then(() => fs.writeFile(dataFile(), JSON.stringify(data, null, 2), 'utf8'))
}
function saveRunsSoon(): void {
  if (saveTimer) return
  saveTimer = setTimeout(() => {
    saveTimer = null
    fs.writeFile(runsFile(), JSON.stringify(runs.slice(0, MAX_RUNS)), 'utf8').catch(() => {})
  }, 800)
}

function broadcast(channel: string, payload: unknown): void {
  for (const w of BrowserWindow.getAllWindows())
    if (!w.isDestroyed() && !isPopup(w)) w.webContents.send(channel, payload)
}

export function getState(): WorkflowState {
  return {
    folders: data.folders,
    workflows: data.workflows,
    recipes: data.recipes,
    watching: [...watchers.keys()]
  }
}
const pushState = (): void => broadcast('wf:state', getState())
let runsTimer: NodeJS.Timeout | null = null
/** 画面へ実行履歴を送る (まとめて送る) */
function pushRuns(): void {
  if (runsTimer) return
  runsTimer = setTimeout(() => {
    runsTimer = null
    broadcast('wf:runs', runs.slice(0, 100))
  }, 60)
}

export const listRuns = (workflowId?: string): WorkflowRun[] =>
  (workflowId ? runs.filter((r) => r.workflowId === workflowId) : runs).slice(0, 100)

/* ---------------- 便利関数 ---------------- */

const newId = (): string => Math.random().toString(36).slice(2, 10)
const norm = (p: string): string => resolve(p).toLowerCase()
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const pad = (n: number): string => String(n).padStart(2, '0')

function dateVars(d = new Date()): Record<string, string> {
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  const time = `${pad(d.getHours())}-${pad(d.getMinutes())}`
  return { date, time, datetime: `${date}_${time}` }
}

const IGNORE = [
  /(^|[\\/])(\.git|node_modules|\.venv|__pycache__)([\\/]|$)/,
  /(^|[\\/])~\$/,
  /\.(tmp|temp|crdownload|part|partial|download|swp)$/i,
  /(^|[\\/])(\.DS_Store|Thumbs\.db|desktop\.ini)$/i
]
const ignored = (p: string): boolean => IGNORE.some((r) => r.test(p))

/** *.png, report/** などのパターン (「,」「;」区切り) */
function globMatch(pattern: string, rel: string): boolean {
  const list = pattern
    .split(/[,;]/)
    .map((s) => s.trim())
    .filter(Boolean)
  if (!list.length) return true
  const r = rel.replace(/\\/g, '/')
  const name = r.split('/').pop() ?? r
  return list.some((p) => {
    const re = new RegExp(
      '^' +
        p
          .replace(/\\/g, '/')
          .replace(/[.+^${}()|[\]]/g, '\\$&')
          .replace(/\*\*\//g, '')
          .replace(/\*\*/g, '')
          .replace(/\*/g, '[^/]*')
          .replace(/\?/g, '[^/]')
          .replace(//g, '(?:.*/)?')
          .replace(//g, '.*') +
        '$',
      'i'
    )
    return p.includes('/') ? re.test(r) : re.test(name)
  })
}

/** Office などで開いている (ロックファイルがある) か */
function isLocked(p: string): boolean {
  const dir = dirname(p)
  const name = basename(p)
  return [name, name.slice(1), name.slice(2)].some((n) => n && existsSync(join(dir, `~$${n}`)))
}

function findRepoRoot(p: string): string | null {
  let d = resolve(p)
  for (let i = 0; i < 40; i++) {
    if (existsSync(join(d, '.git'))) return d
    const up = dirname(d)
    if (up === d) return null
    d = up
  }
  return null
}

const folderOf = (id?: string): WatchFolder | undefined =>
  id ? data.folders.find((f) => f.id === id) : undefined

function inFolder(p: string, root: string): boolean {
  const rel = relative(root, p)
  return !!rel && !rel.startsWith('..') && !rel.includes(':')
}

/** きっかけ (ファイルの変化) の絞り込みに当てはまるか */
function matchesTrigger(t: Extract<Trigger, { type: 'file' }>, root: string, p: string): boolean {
  if (!inFolder(p, root) || ignored(p)) return false
  const rel = relative(root, p)
  if (!t.subfolders && rel.includes(sep)) return false
  if (t.kinds.length) {
    const k = kindOfExt(extname(p).slice(1))
    if (!k || !t.kinds.includes(k)) return false
  }
  return globMatch(t.pattern, rel)
}

/* ---------------- 自分が起こした変化 (ループ防止) ---------------- */

const selfTouched = new Map<string, number>()
/** この中の変化はすべて自分のもの (レシピで作ったフォルダなど) */
const selfTrees = new Map<string, number>()
function markSelf(paths: string[]): void {
  const until = Date.now() + 8000
  for (const p of paths) selfTouched.set(norm(p), until)
}
function markSelfTree(dir: string, ms = 60_000): void {
  selfTrees.set(norm(dir), Date.now() + ms)
}
function isSelf(p: string): boolean {
  const n = norm(p)
  const now = Date.now()
  for (const [d, until] of selfTrees) {
    if (until < now) selfTrees.delete(d)
    else if (n === d || n.startsWith(d + sep)) return true
  }
  const t = selfTouched.get(n)
  if (t === undefined) return false
  if (t < now) {
    selfTouched.delete(n)
    return false
  }
  return true
}

/* ---------------- 順番待ち (同じリポジトリへの git 操作など) ---------------- */

const locks = new Map<string, Promise<unknown>>()
async function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve()
  const next = prev.catch(() => {}).then(fn)
  locks.set(key, next)
  try {
    return await next
  } finally {
    if (locks.get(key) === next) locks.delete(key)
  }
}

/* ---------------- フォルダの監視 ---------------- */

interface Pending {
  files: Map<string, FileEvent>
  timer: NodeJS.Timeout | null
}
const watchers = new Map<string, FSWatcher>()
const pending = new Map<string, Pending>()
const running = new Set<string>()

function neededFolders(): Set<string> {
  const ids = new Set<string>()
  for (const w of data.workflows)
    if (w.enabled && w.trigger.type === 'file') {
      const f = folderOf(w.trigger.folderId)
      if (f && !f.paused && existsSync(f.path)) ids.add(f.id)
    }
  return ids
}

/** 使っているフォルダだけ監視する */
function reconcileWatchers(): void {
  const need = started ? neededFolders() : new Set<string>()
  for (const [id, w] of watchers)
    if (!need.has(id)) {
      w.close()
      watchers.delete(id)
    }
  for (const id of need) {
    if (watchers.has(id)) continue
    const f = folderOf(id)!
    try {
      const w = watch(f.path, { recursive: true, persistent: false })
      w.on('change', (type, name) => void onFsEvent(f.id, String(type), String(name ?? '')))
      w.on('error', () => {
        w.close()
        watchers.delete(id)
        pushState()
      })
      watchers.set(id, w)
    } catch {
      /* 監視できないフォルダ */
    }
  }
}

async function onFsEvent(folderId: string, type: string, name: string): Promise<void> {
  const f = folderOf(folderId)
  if (!f || !name) return
  const full = join(f.path, name)
  // Office のロックファイルが消えた = 閉じた。待っているワークフローを確かめ直す
  if (/(^|[\\/])~\$/.test(name)) {
    for (const [wid, p] of pending) if (p.files.size && !p.timer) schedule(wid, 500)
    return
  }
  if (ignored(full) || isSelf(full)) return
  const st = await fs.stat(full).catch(() => null)
  if (st?.isDirectory()) return
  let ev: FileEvent
  if (!st) ev = 'remove'
  else {
    const born = st.birthtimeMs > 0 ? Date.now() - st.birthtimeMs < 30_000 : type === 'rename'
    ev = type === 'rename' && born ? 'add' : 'change'
  }
  for (const w of data.workflows) {
    const t = w.trigger
    if (!w.enabled || t.type !== 'file' || t.folderId !== folderId) continue
    if (!t.events.includes(ev) && !(ev === 'change' && t.events.includes('add'))) continue
    if (!matchesTrigger(t, f.path, full)) continue
    const p = pending.get(w.id) ?? { files: new Map(), timer: null }
    pending.set(w.id, p)
    const prev = p.files.get(full)
    // 追加→変更は「追加」、追加→削除は無かったことに
    if (prev === 'add' && ev === 'remove') p.files.delete(full)
    else if (prev === 'add' && ev === 'change') p.files.set(full, 'add')
    else p.files.set(full, ev)
    schedule(w.id, Math.max(1, t.quietSec) * 1000)
  }
}

function schedule(wid: string, ms: number): void {
  const p = pending.get(wid)
  if (!p) return
  if (p.timer) clearTimeout(p.timer)
  p.timer = setTimeout(() => {
    p.timer = null
    flush(wid).catch(() => {})
  }, ms)
}

async function sizes(paths: string[]): Promise<string> {
  const s = await Promise.all(
    paths.map((p) =>
      fs.stat(p).then(
        (x) => x.size,
        () => -1
      )
    )
  )
  return s.join(',')
}

/** 変化が落ち着いたので実行する */
async function flush(wid: string): Promise<void> {
  const w = data.workflows.find((x) => x.id === wid)
  const p = pending.get(wid)
  if (!w || !p || !p.files.size) return
  if (!w.enabled || w.trigger.type !== 'file') {
    pending.delete(wid)
    return
  }
  if (running.has(wid)) return // 終わったらもう一度呼ばれる
  const t = w.trigger
  // 「変更」だけを見ないときは、追加のあとの変更以外を落とす
  for (const [f, e] of p.files) if (!t.events.includes(e)) p.files.delete(f)
  if (!p.files.size) return void pending.delete(wid)
  const live = [...p.files].filter(([, e]) => e !== 'remove').map(([f]) => f)
  // 書き込み途中でないか (サイズが変わらないか)
  const a = await sizes(live)
  await sleep(700)
  if ((await sizes(live)) !== a) return schedule(wid, 2000)
  // 開いている間は待つ
  if (t.whenClosed && live.some(isLocked)) return schedule(wid, 5000)

  const files = [...p.files]
  pending.delete(wid)
  const n = files.length
  const kinds = new Set(files.map(([, e]) => e))
  const word =
    kinds.size === 1 ? { add: '追加', change: '変更', remove: '削除' }[files[0][1]] : '変化'
  await runWorkflow(w, {
    files: files.filter(([, e]) => e !== 'remove').map(([f]) => f),
    removed: files.filter(([, e]) => e === 'remove').map(([f]) => f),
    cause: `${n} 件のファイルが${word}`,
    auto: true
  })
}

/* ---------------- 時刻・間隔 ---------------- */

let clock: NodeJS.Timeout | null = null
const lastTick = new Map<string, number>()

const dayOk = (t: Extract<Trigger, { type: 'schedule' }>, d = new Date()): boolean =>
  !t.weekdays?.length || t.weekdays.includes(d.getDay())

function tick(): void {
  const now = new Date()
  for (const w of data.workflows) {
    const t = w.trigger
    if (!w.enabled || t.type !== 'schedule') continue
    const last = lastTick.get(w.id) ?? 0
    if (t.mode === 'interval') {
      const ms = Math.max(1, t.minutes) * 60_000
      if (!last) lastTick.set(w.id, Date.now())
      else if (Date.now() - last >= ms) {
        lastTick.set(w.id, Date.now())
        if (dayOk(t)) void runFromFolder(w, `${t.minutes} 分ごと`)
      }
    } else {
      const hm = `${pad(now.getHours())}:${pad(now.getMinutes())}`
      if (hm === t.time && Date.now() - last > 61_000 && dayOk(t)) {
        lastTick.set(w.id, Date.now())
        void runFromFolder(w, `毎日 ${t.time}`)
      }
    }
  }
}

/** 閉じていた間に逃した予定 (起動時に 1 回だけ) */
function missedSchedule(t: Extract<Trigger, { type: 'schedule' }>, since: number): boolean {
  if (!t.catchUp || !since) return false
  const now = Date.now()
  if (t.mode === 'interval') return now - since >= Math.max(1, t.minutes) * 60_000
  const [h, m] = t.time.split(':').map(Number)
  // since から今までの間に、予定の時刻 (動かす曜日) があったか
  const d = new Date(since)
  d.setSeconds(0, 0)
  for (let i = 0; i < 8; i++) {
    const at = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i, h, m).getTime()
    if (at > now) break
    if (at > since && dayOk(t, new Date(at))) return true
  }
  return false
}

/** フォルダ直下のファイル (時刻・手動・起動時のきっかけ用) */
async function filesIn(folderId?: string, limit = 500): Promise<string[]> {
  const f = folderOf(folderId)
  if (!f) return []
  const list = await fs.readdir(f.path, { withFileTypes: true }).catch(() => [])
  return list
    .filter((d) => d.isFile() && !ignored(d.name))
    .slice(0, limit)
    .map((d) => join(f.path, d.name))
}

/** 指定したフォルダ直下のファイル (丸ボタンから: 開いているフォルダ) */
async function filesInPath(dir: string, limit = 500): Promise<string[]> {
  const list = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
  return list
    .filter((d) => d.isFile() && !ignored(d.name))
    .slice(0, limit)
    .map((d) => join(dir, d.name))
}

async function runFromFolder(
  w: Workflow,
  cause: string,
  o: RunOptions & { auto?: boolean } = {}
): Promise<WorkflowRun> {
  const t = w.trigger
  // その場で選んだフォルダ・ファイルがあれば、そちらを使う
  if (o.folder || o.files?.length) {
    const folder = o.folder ? resolve(o.folder) : undefined
    if (folder && !existsSync(folder)) throw new Error(`フォルダが見つかりません: ${folder}`)
    const files = o.files?.length
      ? o.files.filter((f) => existsSync(f)).map((f) => resolve(f))
      : await filesInPath(folder!)
    const where = o.files?.length
      ? `選んだ ${files.length} 件`
      : `${basename(folder!) || folder} の ${files.length} 件`
    return runWorkflow(w, {
      ...o,
      files,
      removed: [],
      cause: `${cause}（${where}）`,
      auto: o.auto ?? false,
      folderPath: folder ?? (files[0] ? dirname(files[0]) : undefined)
    })
  }
  const files = t.type === 'file' ? [] : await filesIn(t.folderId)
  return runWorkflow(w, { ...o, files, removed: [], cause, auto: o.auto ?? true })
}

/* ---------------- 条件 ---------------- */

interface Verdict {
  ok: boolean
  why?: string
}

function ruleLabel(r: CondRule): string {
  if (r.field === 'closed') return 'アプリで開いている'
  if (r.field === 'newer') return `${r.value || 'pdf'} の方が新しい`
  return `「${condSummary({ mode: 'all', rules: [r] })}」に当てはまらない`
}

/** 対象のフォルダ (その場で選んだフォルダ・監視フォルダ・最初のファイルのフォルダ) */
function baseDir(ctx: RunCtx): string | undefined {
  return ctx.folder?.path ?? (ctx.files[0] ? dirname(ctx.files[0]) : undefined)
}

/** 対象のフォルダ直下にある名前 (1 回の実行の中では 1 度だけ読む) */
async function folderNames(ctx: RunCtx): Promise<string[]> {
  const dir = baseDir(ctx)
  if (!dir) return []
  ctx.dirCache ??= new Map()
  const hit = ctx.dirCache.get(dir)
  if (hit) return hit
  const list = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
  const names = list.filter((d) => d.isFile() && !ignored(d.name)).map((d) => d.name)
  ctx.dirCache.set(dir, names)
  return names
}

async function evalRule(r: CondRule, file: string | null, ctx: RunCtx): Promise<boolean> {
  const list = r.value
    .split(/[,、\s]+/)
    .map((s) => s.trim().toLowerCase().replace(/^\./, ''))
    .filter(Boolean)
  const neg = r.op === 'not'
  if (r.field === 'weekday') return list.includes(WEEKDAYS[new Date().getDay()]) !== neg
  if (r.field === 'hour') {
    const h = new Date().getHours()
    const v = Number(r.value)
    return r.op === 'gt' ? h >= v : h < v
  }
  if (r.field === 'count') {
    const n = ctx.files.length + ctx.removed.length
    const v = Number(r.value) || 0
    return r.op === 'gt' ? n >= v : n < v
  }
  if (r.field === 'hasKind' || r.field === 'hasName') {
    const names = await folderNames(ctx)
    const hit = names.some((n) =>
      r.field === 'hasKind'
        ? list.includes(kindOfExt(extname(n).slice(1)) ?? '')
        : r.value
            .split(/[,、]/)
            .map((p) => p.trim())
            .filter(Boolean)
            .some((p) => globMatch(p.includes('*') ? p : `*${p}*`, n))
    )
    return hit !== neg
  }
  if (r.field === 'gitChanges') {
    const from = baseDir(ctx)
    const root = from ? findRepoRoot(from) : null
    if (!root) return neg // リポジトリでなければ「変更はない」
    const st = await gitStatus(root).catch(() => null)
    return !!st?.files?.length !== neg
  }
  if (!file) return true // ファイルが無いきっかけでは、ファイルの条件は見ない
  const name = basename(file)
  const ext = extname(file).slice(1).toLowerCase()
  const stem = basename(file, extname(file))
  const v = r.value.trim().toLowerCase()
  switch (r.field) {
    case 'kind':
      return list.includes(kindOfExt(ext) ?? '') !== neg
    case 'ext':
      return list.includes(ext) !== neg
    case 'name': {
      const n = name.toLowerCase()
      if (r.op === 'contains') return n.includes(v)
      if (r.op === 'not') return !n.includes(v)
      if (r.op === 'starts') return n.startsWith(v)
      if (r.op === 'ends') return stem.toLowerCase().endsWith(v)
      return globMatch(r.value, name)
    }
    case 'path': {
      const root = ctx.folder?.path
      const rel = (root && inFolder(file, root) ? relative(root, dirname(file)) : dirname(file))
        .replace(/\\/g, '/')
        .toLowerCase()
      const hit = rel.split('/').includes(v.replace(/[\\/]+$/, '')) || rel.includes(v)
      return hit !== neg
    }
    case 'size': {
      const st = await fs.stat(file).catch(() => null)
      if (!st) return false
      const kb = st.size / 1024
      return r.op === 'gt' ? kb > Number(r.value) : kb < Number(r.value)
    }
    case 'age': {
      const st = await fs.stat(file).catch(() => null)
      if (!st) return false
      const days = (Date.now() - st.mtimeMs) / 86_400_000
      return r.op === 'lt' ? days <= Number(r.value) : days >= Number(r.value)
    }
    case 'content': {
      if (!v) return true
      if (!isIndexable(file)) return neg // 文字を取り出せない形式は「含まない」
      const st = await fs.stat(file).catch(() => null)
      if (!st || st.size > 30 * 1024 * 1024) return neg
      const text = await extractText(file, 400_000).catch(() => '')
      return text.toLowerCase().includes(v) !== neg
    }
    case 'closed':
      return !isLocked(file)
    case 'newer': {
      const st = await fs.stat(file).catch(() => null)
      if (!st) return false
      const outExt = list[0] || 'pdf'
      const dirs = [dirname(file), ...ctx.outDirs]
      for (const d of dirs) {
        const o = await fs.stat(join(d, `${stem}.${outExt}`)).catch(() => null)
        if (o && o.mtimeMs >= st.mtimeMs) return false
      }
      return true
    }
  }
  return true
}

async function evalGroup(g: CondGroup, file: string | null, ctx: RunCtx): Promise<Verdict> {
  if (!g.rules.length) return { ok: true }
  let firstWhy: string | undefined
  for (const r of g.rules) {
    const v = isGroup(r)
      ? await evalGroup(r, file, ctx)
      : { ok: await evalRule(r, file, ctx), why: ruleLabel(r) }
    if (g.mode === 'any' && v.ok) return { ok: true }
    if (g.mode === 'all' && !v.ok) return { ok: false, why: v.why }
    if (!v.ok) firstWhy ??= v.why
  }
  return g.mode === 'all' ? { ok: true } : { ok: false, why: firstWhy ?? 'どれにも当てはまらない' }
}

/* ---------------- 実行の状態 ---------------- */

interface StartInput {
  files: string[]
  removed: string[]
  cause: string
  dry?: boolean
  /** 自動のきっかけで動いたか (危険な手順の前に承認を挟む) */
  auto: boolean
  stepMode?: boolean
  inputs?: Record<string, string>
  /** この番号の手順から始める (途中から再実行) */
  startIndex?: number
  /** 対象のフォルダ (監視フォルダの代わりに使う) */
  folderPath?: string
}

/** レーンをまたいで共有する、実行全体の制御 */
interface RunControl {
  cancelled: boolean
  stepMode: boolean
}

interface RunCtx {
  wf: Workflow
  run: WorkflowRun
  ctl: RunControl
  files: string[]
  removed: string[]
  /** 動かした・作ったファイル (git の対象に含める) */
  touched: Set<string>
  dry: boolean
  auto: boolean
  inputs: Record<string, string>
  /** レシピで作ったフォルダ */
  project?: string
  folder?: WatchFolder
  /** 後の手順で使う出力先 (「出力より新しい」の判定用) */
  outDirs: string[]
  lane?: number
  /** 「フォルダを作る」で作ったフォルダ ({{newFolder}}) */
  newFolder?: string
  /** 条件で読んだフォルダの中身 */
  dirCache?: Map<string, string[]>
  /** 確認して直す画面から返った予定 */
  reviewEdits?: ReviewItem[]
}

interface StepResult {
  message: string
  /** 条件に当てはまらず、ここで終わり */
  stop?: boolean
  /** 却下・中止 */
  halt?: boolean
}

class SkipError extends Error {}

const activeRuns = new Map<string, RunCtx>()
const gateWaiters = new Map<string, (d: GateDecision) => void>()
/** 確認して直す画面から返った予定 */
const gateEdits = new Map<string, ReviewItem[]>()

/** 承認・ステップ実行で止まって、画面からの指示を待つ */
async function waitGate(
  ctx: RunCtx,
  g: Omit<RunGate, 'id' | 'since'>,
  onTimeout: GateDecision = 'stop'
): Promise<GateDecision> {
  if (ctx.ctl.cancelled) return 'stop'
  const run = ctx.run
  const gate: RunGate = { ...g, id: newId(), since: Date.now() }
  run.gates = [...(run.gates ?? []), gate]
  run.status = 'waiting'
  pushRuns()
  saveRunsSoon()
  const closeNotice =
    g.kind !== 'step'
      ? notify({
          kind: 'approve',
          title: `「${ctx.wf.name}」が承認を待っています`,
          body: g.message.slice(0, 200),
          onClick: () => openApp(run.id)
        })
      : undefined
  const key = `${run.id}:${gate.id}`
  let timer: NodeJS.Timeout | null = null
  const d = await new Promise<GateDecision>((res) => {
    gateWaiters.set(key, res)
    if (g.deadline) timer = setTimeout(() => res(onTimeout), Math.max(0, g.deadline - Date.now()))
  })
  if (timer) clearTimeout(timer)
  closeNotice?.()
  gateWaiters.delete(key)
  ctx.reviewEdits = gateEdits.get(key)
  gateEdits.delete(key)
  run.gates = (run.gates ?? []).filter((x) => x.id !== gate.id)
  run.status = run.gates.length ? 'waiting' : 'running'
  pushRuns()
  return d
}

function openApp(runId?: string): void {
  const w = mainWindow()
  if (!w) return
  if (w.isMinimized()) w.restore()
  w.show()
  w.focus()
  broadcast('wf:open', runId ?? '')
}

/** 画面からの指示 (承認 / 却下 / 最後まで) */
export function decideGate(
  runId: string,
  gateId: string,
  d: GateDecision,
  edits?: ReviewItem[]
): void {
  const key = `${runId}:${gateId}`
  if (edits && Array.isArray(edits))
    gateEdits.set(
      key,
      edits.map((e) => ({ from: String(e.from), to: String(e.to ?? '') }))
    )
  gateWaiters.get(key)?.(d)
}

/** 実行を止める (待っているところもすべて止める) */
export function cancelRun(runId: string): void {
  const ctx = activeRuns.get(runId)
  if (!ctx) return
  ctx.ctl.cancelled = true
  for (const g of ctx.run.gates ?? []) decideGate(runId, g.id, 'stop')
}

/* ---------------- 手順の実行 ---------------- */

function vars(ctx: RunCtx): Record<string, string> {
  const names = [...new Set(ctx.files.map((f) => basename(f)))]
  const shown =
    names.slice(0, 5).join(', ') + (names.length > 5 ? ` ほか ${names.length - 5} 件` : '')
  const q = (s: string): string =>
    process.platform === 'win32' ? `"${s.replace(/"/g, '')}"` : `'${s.replace(/'/g, `'\\''`)}'`
  const inputs = Object.fromEntries(Object.entries(ctx.inputs).map(([k, v]) => [`input.${k}`, v]))
  return {
    ...dateVars(),
    ...inputs,
    count: String(ctx.files.length + ctx.removed.length),
    names: shown || ctx.removed.map((f) => basename(f)).join(', '),
    file: ctx.files[0] ?? '',
    name: names[0] ?? '',
    folder: ctx.folder?.path ?? '',
    newFolder: ctx.newFolder ?? '',
    project: ctx.project ?? '',
    workflow: ctx.wf.name,
    'files.quoted': ctx.files.map(q).join(' ')
  }
}

function fileVars(p: string, i: number): Record<string, string> {
  const ext = extname(p)
  return {
    ...dateVars(),
    name: basename(p, ext),
    ext,
    n: String(i + 1),
    parent: basename(dirname(p))
  }
}

const need = (files: string[]): void => {
  if (!files.length) throw new SkipError('対象のファイルがありません')
}

const isArchive = (f: string): boolean => ARCHIVE_EXTS.includes(extname(f).slice(1).toLowerCase())

/** 「仕分ける」で入れるフォルダの名前 */
async function sortFolderOf(f: string, by: Extract<Step, { type: 'sort' }>['by']): Promise<string> {
  const ext = extname(f).slice(1).toLowerCase()
  if (by === 'kind') return FILE_KINDS.find((k) => k.exts.includes(ext))?.label ?? 'その他'
  if (by === 'ext') return ext ? ext.toUpperCase() : '拡張子なし'
  const st = await fs.stat(f).catch(() => null)
  const d = new Date(st?.mtimeMs ?? Date.now())
  if (by === 'year') return String(d.getFullYear())
  if (by === 'month') return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
  return dateVars(d).date
}

/** 中身のないフォルダ (中に空のフォルダしかないものも含む)。いちばん上のものだけ返す */
async function emptyFolders(root: string): Promise<string[]> {
  const JUNK = /^(thumbs\.db|desktop\.ini|\.ds_store)$/i
  const found: string[] = []
  let seen = 0
  // 戻り値: そのフォルダが空か
  async function walk(d: string, depth: number): Promise<boolean> {
    if (++seen > 20000 || depth > 12) return false
    const list = await fs.readdir(d, { withFileTypes: true }).catch(() => null)
    if (!list) return false
    let empty = true
    const emptyKids: string[] = []
    for (const e of list) {
      const p = join(d, e.name)
      if (e.isDirectory()) {
        if (ignored(p) || e.name.startsWith('.')) {
          empty = false
          continue
        }
        if (await walk(p, depth + 1)) emptyKids.push(p)
        else empty = false
      } else if (!JUNK.test(e.name)) empty = false
    }
    // 自分ごと空なら親にまかせる (いちばん上だけを消す)
    if (!empty || depth === 0) found.push(...emptyKids)
    return empty
  }
  await walk(root, 0)
  return found
}

function resolveDir(t: string, ctx: RunCtx): string {
  const d = fillTemplate(t.trim(), vars(ctx))
  if (!d) return ''
  if (/^([a-zA-Z]:[\\/]|[\\/]|~)/.test(d)) return d.replace(/^~/, homedir())
  // 相対パスは監視フォルダ (無ければ最初のファイルのフォルダ) から
  const base = ctx.folder?.path ?? (ctx.files[0] ? dirname(ctx.files[0]) : homedir())
  return join(base, d)
}

function repoOf(step: { repo: string }, ctx: RunCtx): string {
  const given = resolveDir(step.repo, ctx)
  const from = given || ctx.project || ctx.files[0] || ctx.removed[0] || ctx.folder?.path
  const root = from ? findRepoRoot(from) : null
  if (!root)
    throw new Error('git のリポジトリが見つかりません（リポジトリのフォルダを指定してください）')
  return root
}

function runCommand(cmd: string, cwd: string, ctx: RunCtx): Promise<string> {
  return new Promise((res, rej) => {
    const child = spawn(cmd, {
      cwd,
      shell: true,
      windowsHide: true,
      env: {
        ...process.env,
        FILEHUB_FILES: ctx.files.join('\n'),
        FILEHUB_FILE: ctx.files[0] ?? '',
        FILEHUB_FOLDER: ctx.folder?.path ?? '',
        FILEHUB_PROJECT: ctx.project ?? ''
      }
    })
    let out = ''
    const add = (d: Buffer): void => {
      out = (out + d.toString('utf8')).slice(-4000)
    }
    child.stdout.on('data', add)
    child.stderr.on('data', add)
    const timer = setTimeout(() => child.kill(), 10 * 60_000)
    child.on('error', (e) => {
      clearTimeout(timer)
      rej(e)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      const tail = out.trim().split(/\r?\n/).slice(-6).join('\n')
      if (code === 0) res(tail || '完了')
      else rej(new Error(`終了コード ${code}\n${tail}`))
    })
  })
}

function gitInit(dir: string): Promise<void> {
  return new Promise((res, rej) =>
    execFile(
      'git',
      ['-c', 'init.defaultBranch=main', 'init'],
      { cwd: dir, windowsHide: true },
      (e, _o, err) => (e ? rej(new Error(String(err || e.message))) : res())
    )
  )
}

const DEVCONTAINER: Record<Recipe['base'], (r: Recipe) => object> = {
  python: (r) => ({
    name: '{{name}}',
    image: `mcr.microsoft.com/devcontainers/python:${r.python || '3.12'}`,
    features: { 'ghcr.io/va-h/devcontainers-features/uv:1': {} },
    postCreateCommand: 'uv sync'
  }),
  app: (r) => ({
    name: '{{name}}',
    image: 'mcr.microsoft.com/devcontainers/typescript-node:22',
    postCreateCommand: `${r.manager} install`
  }),
  empty: () => ({ name: '{{name}}', image: 'mcr.microsoft.com/devcontainers/base:ubuntu' })
}

/** レシピどおりに開発環境を作る */
async function runRecipe(s: Extract<Step, { type: 'recipe' }>, ctx: RunCtx): Promise<StepResult> {
  const r = data.recipes.find((x) => x.id === s.recipeId)
  if (!r) throw new Error('レシピが見つかりません（レシピを選び直してください）')
  const parent = resolveDir(s.parentDir, ctx)
  const name = fillTemplate(s.name, vars(ctx)).trim()
  if (!parent) throw new Error('作る場所を指定してください')
  if (!name || /[\\/:*?"<>|]/.test(name)) throw new Error(`プロジェクト名「${name}」が使えません`)
  const target = join(parent, name)
  const nv = { ...vars(ctx), name, project: target }
  if (ctx.dry)
    return {
      message: `${target} に作ります（${r.name}）\n` + recipeSummary(r).join('\n')
    }
  if (existsSync(target)) throw new Error(`「${target}」はすでにあります`)
  await fs.mkdir(parent, { recursive: true })
  markSelfTree(target, 30 * 60_000)
  const lines: string[] = []
  const log = (kind: DevLog['kind'], text: string): void => {
    if (kind === 'out' || kind === 'err') return
    lines.push(text)
  }
  const job = `wf-${newId()}`
  const done: string[] = []
  const step = async (label: string, fn: () => Promise<unknown>): Promise<void> => {
    try {
      await fn()
      done.push(`✓ ${label}`)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      throw new Error(`${done.join('\n')}\n✕ ${label}: ${msg}`.trim(), { cause: e })
    }
  }

  if (r.base === 'python')
    await step(`uv で Python ${r.python} のプロジェクト`, () =>
      createProject(
        {
          kind: 'python',
          parentDir: parent,
          name,
          python: r.python,
          layout: r.layout,
          packages: r.packages,
          git: false
        },
        job,
        log
      )
    )
  else if (r.base === 'app')
    await step(`${r.template} のひな形`, async () => {
      await createProject(
        {
          kind: 'app',
          parentDir: parent,
          name,
          template: r.template,
          manager: r.manager,
          nodeVersion: null,
          install: true,
          git: false
        },
        job,
        log
      )
      if (r.packages.length)
        await packageAction(target, { op: 'add', packages: r.packages, dev: false }, job, log)
    })
  else await step('フォルダを作る', () => fs.mkdir(target, { recursive: true }))

  if (r.devPackages.length && r.base !== 'empty')
    await step(`開発用ライブラリ ${r.devPackages.join(' ')}`, () =>
      packageAction(target, { op: 'add', packages: r.devPackages, dev: true }, job, log)
    )
  for (const f of r.files) {
    const rel = fillTemplate(f.path, nv)
    const full = resolve(target, rel)
    if (!full.startsWith(resolve(target) + sep))
      throw new Error(`ファイルの場所「${rel}」が使えません`)
    await step(`ファイル ${rel}`, async () => {
      await fs.mkdir(dirname(full), { recursive: true })
      await fs.writeFile(full, fillTemplate(f.content, nv), 'utf8')
    })
  }
  if (r.devcontainer)
    await step('devcontainer.json', async () => {
      await fs.mkdir(join(target, '.devcontainer'), { recursive: true })
      const json = fillTemplate(JSON.stringify(DEVCONTAINER[r.base](r), null, 2), nv)
      await fs.writeFile(join(target, '.devcontainer', 'devcontainer.json'), json + '\n', 'utf8')
    })
  for (const c of r.commands.map((x) => x.trim()).filter(Boolean)) {
    const cmd = fillTemplate(c, nv)
    await step(`$ ${cmd}`, () => runCommand(cmd, target, { ...ctx, project: target }))
  }
  if (r.git.init) {
    await step('git init', async () => {
      if (!existsSync(join(target, '.git'))) await gitInit(target)
      if (!existsSync(join(target, '.gitignore')))
        await fs.writeFile(
          join(target, '.gitignore'),
          r.base === 'python'
            ? '.venv/\n__pycache__/\n*.pyc\n.env\n'
            : r.base === 'app'
              ? 'node_modules/\ndist/\n.env\n'
              : '.env\n',
          'utf8'
        )
    })
    if (r.git.firstCommit)
      await step('最初のコミット', () => gitCommit(target, `初期構成（レシピ: ${r.name}）`, 'all'))
    const url = fillTemplate(r.git.remoteUrl.trim(), nv)
    if (url) await step(`リモート登録 ${url}`, () => gitAddRemote(target, url))
  }
  ctx.project = target
  ctx.files = [target]
  ctx.touched.add(target)
  return { message: `${target} を作りました\n${done.join('\n')}` }
}

function recipeSummary(r: Recipe): string[] {
  const out: string[] = []
  if (r.base === 'python') out.push(`uv で Python ${r.python}`)
  else if (r.base === 'app') out.push(`${r.template}（${r.manager}）`)
  if (r.packages.length) out.push(`ライブラリ: ${r.packages.join(' ')}`)
  if (r.git.init) out.push('git init' + (r.git.firstCommit ? '・最初のコミット' : ''))
  return out
}

/** 意味で仕分ける: 分ける先ごとのファイル (もう入っているものは除く) */
async function aiSortGroups(
  s: Extract<Step, { type: 'aiSort' }>,
  ctx: RunCtx
): Promise<{ root: string; groups: Map<string, string[]>; labels: string[]; reused: number }> {
  const root = resolveDir(s.dest, ctx) || baseDir(ctx)
  if (!root) throw new Error('仕分け先のフォルダを指定してください')
  const other = s.other.trim().replace(/[\\/:*?"<>|]/g, '_')
  let labels = splitLabels(s.labels)
  if (!labels.length) {
    const list = await fs.readdir(root, { withFileTypes: true }).catch(() => [])
    labels = list
      .filter((d) => d.isDirectory() && !d.name.startsWith('.') && !ignored(d.name))
      .map((d) => d.name)
      .filter((n) => n !== other)
  }
  if (!labels.length)
    throw new Error('仕分け先にフォルダがありません。「分ける先」に名前を書いてください')
  // 分ける先の説明: 名前 + (あれば) 中のファイル名
  const descs = await Promise.all(
    labels.map(async (l) => {
      const names = (await fs.readdir(join(root, l)).catch(() => [] as string[]))
        .filter((n) => !n.startsWith('.') && !ignored(n))
        .slice(0, 30)
      return names.length ? `${l}（例: ${names.join('、')}）` : l
    })
  )
  const lv = await textVectors(descs, 'query')
  const { vecs, reused } = await fileVectors(ctx.files, {
    onProgress: () => {
      if (ctx.ctl.cancelled) throw new Error('中止しました')
    }
  })
  const best = ctx.files.map((f, i) => {
    let k = 0
    let sc = -2
    lv.forEach((v, j) => {
      const d = similarity(vecs[i], v)
      if (d > sc) [sc, k] = [d, j]
    })
    return { f, label: labels[k], score: sc }
  })
  const topAll = Math.max(...best.map((b) => b.score))
  const groups = new Map<string, string[]>()
  for (const b of best) {
    const sub = other && b.score < topAll - 0.15 ? other : b.label
    if (norm(dirname(b.f)) === norm(join(root, sub))) continue // もう入っている
    groups.set(sub, [...(groups.get(sub) ?? []), b.f])
  }
  return { root, groups, labels: other ? [...labels, other] : labels, reused }
}

type ReviewOp = 'move' | 'copy' | 'rename'

/** 確認して直すための予定 (どのファイルを、どこへ・どんな名前に) */
async function planOf(
  s: Step,
  ctx: RunCtx
): Promise<{ op: ReviewOp; items: ReviewItem[]; choices: string[] }> {
  switch (s.type) {
    case 'move':
    case 'copy': {
      let dest = resolveDir(s.dest, ctx)
      if (!dest) throw new Error('移動先のフォルダを指定してください')
      if (s.subfolder.trim()) dest = join(dest, fillTemplate(s.subfolder.trim(), vars(ctx)))
      return {
        op: s.type,
        items: ctx.files.map((f) => ({ from: f, to: join(dest, basename(f)) })),
        choices: [dest]
      }
    }
    case 'rename': {
      const pattern = s.pattern.trim() || '{{date}}_{{name}}{{ext}}'
      return {
        op: 'rename',
        items: ctx.files.map((f, i) => ({
          from: f,
          to: join(dirname(f), fillTemplate(pattern, fileVars(f, i)))
        })),
        choices: []
      }
    }
    case 'sort': {
      const root = resolveDir(s.dest, ctx) || baseDir(ctx)
      if (!root) throw new Error('仕分け先のフォルダを指定してください')
      const items: ReviewItem[] = []
      for (const f of ctx.files) {
        const sub = await sortFolderOf(f, s.by)
        if (norm(dirname(f)) === norm(join(root, sub))) continue
        items.push({ from: f, to: join(root, sub, basename(f)) })
      }
      return { op: 'move', items, choices: [...new Set(items.map((i) => dirname(i.to)))] }
    }
    case 'aiSort': {
      const { root, groups, labels } = await aiSortGroups(s, ctx)
      return {
        op: 'move',
        items: [...groups].flatMap(([sub, l]) =>
          l.map((f) => ({ from: f, to: join(root, sub, basename(f)) }))
        ),
        choices: labels.map((l) => join(root, l))
      }
    }
    default:
      throw new Error('この手順は確認して直せません')
  }
}

/** 確かめた予定どおりに動かす (行き先が空のものは外す) */
async function applyPlan(op: ReviewOp, items: ReviewItem[], ctx: RunCtx): Promise<string[]> {
  const out: string[] = []
  for (const it of items) {
    if (ctx.ctl.cancelled) throw new Error('中止しました')
    if (!it.to.trim()) continue
    const dir = dirname(it.to)
    const name = basename(it.to).replace(/[\\/:*?"<>|]/g, '_')
    const free = async (d: string, n: string, self?: string): Promise<string> => {
      const t = join(d, n)
      return existsSync(t) && (!self || norm(t) !== norm(self)) ? uniquePath(d, n) : t
    }
    let res: string
    if (op !== 'copy' && norm(dirname(it.from)) === norm(dir)) {
      // 同じフォルダの中: 名前だけ変える
      if (basename(it.from) === name) {
        out.push(it.from)
        continue
      }
      const target = await free(dir, name, it.from)
      markSelf([it.from, target])
      res = await renamePath(it.from, basename(target))
    } else {
      await fs.mkdir(dir, { recursive: true })
      markSelf([it.from])
      const [p] = op === 'copy' ? await copyPaths([it.from], dir) : await movePaths([it.from], dir)
      res = p
      if (basename(p) !== name) {
        const target = await free(dir, name, p)
        markSelf([p, target])
        res = await renamePath(p, basename(target))
      }
    }
    markSelf([res])
    if (op !== 'copy') ctx.touched.add(it.from)
    ctx.touched.add(res)
    out.push(res)
  }
  return out
}

/** 予定を見せて、直してもらってから動かす */
async function reviewStep(s: Step, ctx: RunCtx): Promise<StepResult> {
  need(ctx.files)
  const plan = await planOf(s, ctx)
  if (!plan.items.length) throw new SkipError('動かすファイルがありません（すべて済んでいます）')
  const verb = plan.op === 'move' ? '移動' : plan.op === 'copy' ? 'コピー' : '名前の変更'
  const d = await waitGate(ctx, {
    kind: 'review',
    label: STEP_INFO[s.type].label,
    message: `${plan.items.length} 件の${verb}の予定を確かめてください`,
    stepId: s.id,
    review: plan
  })
  const edits = ctx.reviewEdits
  ctx.reviewEdits = undefined
  if (d === 'stop') return { message: '確認の画面で止めました', halt: true }
  // 画面から返った予定は、もとの予定にあるファイルだけを使う
  const known = new Map(plan.items.map((i) => [norm(i.from), i]))
  const items = edits
    ? edits
        .filter((e) => known.has(norm(e.from)))
        .map((e) => ({ from: known.get(norm(e.from))!.from, to: e.to }))
    : plan.items
  const skipped = plan.items.length - items.filter((i) => i.to.trim()).length
  const out = await applyPlan(plan.op, items, ctx)
  ctx.files = out
  const changed = edits
    ? items.filter((e) => e.to.trim() && known.get(norm(e.from))!.to !== e.to).length
    : 0
  return {
    message:
      `確かめて ${out.length} 件を${verb}しました` +
      (changed ? `（${changed} 件は行き先・名前を直しました）` : '') +
      (skipped ? `（${skipped} 件は外しました）` : '')
  }
}

async function execStep(s: Step, ctx: RunCtx): Promise<StepResult> {
  const dry = ctx.dry
  if (s.review && REVIEW_STEPS.includes(s.type)) {
    if (!dry) return reviewStep(s, ctx)
    const r = await execStepBody(s, ctx)
    return { ...r, message: `${r.message}\n（実行するときは、動かす前に予定を確かめて直せます）` }
  }
  return execStepBody(s, ctx)
}

async function execStepBody(s: Step, ctx: RunCtx): Promise<StepResult> {
  const dry = ctx.dry
  switch (s.type) {
    case 'filter': {
      if (!ctx.files.length && !ctx.removed.length) {
        const v = await evalGroup(s.cond, null, ctx)
        return v.ok
          ? { message: '当てはまりました' }
          : { message: v.why ?? '当てはまりません', stop: true }
      }
      const keep: string[] = []
      const why: string[] = []
      for (const f of ctx.files) {
        const v = await evalGroup(s.cond, f, ctx)
        if (v.ok) keep.push(f)
        else if (why.length < 3) why.push(`${basename(f)}: ${v.why}`)
      }
      const total = ctx.files.length
      ctx.files = keep
      const msg =
        `${total} 件中 ${keep.length} 件が当てはまりました` +
        (why.length ? `\n${why.join('\n')}` : '')
      return keep.length || ctx.removed.length ? { message: msg } : { message: msg, stop: true }
    }
    case 'if': {
      const v = await evalGroup(s.cond, null, ctx)
      return v.ok
        ? { message: `当てはまったので続けます（${condSummary(s.cond)}）` }
        : { message: `${v.why ?? '当てはまりません'}。ここで終わります`, stop: true }
    }
    case 'pick': {
      need(ctx.files)
      const info = await Promise.all(
        ctx.files.map(async (f) => ({ f, st: await fs.stat(f).catch(() => null) }))
      )
      const key = (x: (typeof info)[number]): number | string =>
        s.by === 'name'
          ? basename(x.f).toLowerCase()
          : s.by === 'size'
            ? (x.st?.size ?? 0)
            : (x.st?.mtimeMs ?? 0)
      info.sort((a, b) => {
        const ka = key(a)
        const kb = key(b)
        const c =
          typeof ka === 'string'
            ? ka.localeCompare(kb as string, 'ja', { numeric: true })
            : ka - (kb as number)
        return s.order === 'desc' ? -c : c
      })
      const total = info.length
      const kept = s.limit > 0 ? info.slice(0, s.limit) : info
      ctx.files = kept.map((x) => x.f)
      const shown = ctx.files.slice(0, 3).map((f) => basename(f))
      return {
        message:
          `${total} 件を並べ替えて ${ctx.files.length} 件を残しました` +
          (shown.length ? `\n${shown.join(', ')}${ctx.files.length > 3 ? ' …' : ''}` : '')
      }
    }
    case 'wait':
      if (!dry) {
        const end = Date.now() + Math.min(3600, Math.max(0, s.sec)) * 1000
        while (Date.now() < end && !ctx.ctl.cancelled) await sleep(Math.min(500, end - Date.now()))
      }
      return { message: `${s.sec} 秒待ちました` }
    case 'approve': {
      const msg = fillTemplate(s.message || '続けてよいですか？', vars(ctx))
      if (dry) return { message: `ここで承認を待ちます: ${msg}（試しなので待たずに進みます）` }
      const deadline = s.timeoutMin > 0 ? Date.now() + s.timeoutMin * 60_000 : undefined
      const d = await waitGate(
        ctx,
        { kind: 'approve', label: '承認を待つ', message: msg, deadline, stepId: s.id },
        s.onTimeout === 'continue' ? 'ok' : 'stop'
      )
      const late = deadline !== undefined && Date.now() >= deadline
      if (d === 'stop')
        return { message: late ? '時間切れのため止めました' : '却下されました', halt: true }
      return { message: late ? '時間切れのため進みました' : '承認されました' }
    }
    case 'move':
    case 'copy': {
      need(ctx.files)
      let dest = resolveDir(s.dest, ctx)
      if (!dest) throw new Error('移動先のフォルダを指定してください')
      if (s.subfolder.trim()) dest = join(dest, fillTemplate(s.subfolder.trim(), vars(ctx)))
      const verb = s.type === 'move' ? '移動' : 'コピー'
      if (dry) {
        ctx.files = ctx.files.map((f) => join(dest, basename(f)))
        return { message: `${ctx.files.length} 件を ${dest} へ${verb}します` }
      }
      await fs.mkdir(dest, { recursive: true })
      markSelf(ctx.files)
      const before = ctx.files
      const out =
        s.type === 'move' ? await movePaths(ctx.files, dest) : await copyPaths(ctx.files, dest)
      markSelf(out)
      if (s.type === 'move') before.forEach((p) => ctx.touched.add(p))
      out.forEach((p) => ctx.touched.add(p))
      ctx.files = out
      return { message: `${out.length} 件を ${dest} へ${verb}しました` }
    }
    case 'rename': {
      need(ctx.files)
      const pattern = s.pattern.trim() || '{{date}}_{{name}}{{ext}}'
      const out: string[] = []
      const shown: string[] = []
      for (let i = 0; i < ctx.files.length; i++) {
        const f = ctx.files[i]
        const next = fillTemplate(pattern, fileVars(f, i))
        if (shown.length < 3) shown.push(`${basename(f)} → ${next}`)
        if (dry) {
          out.push(join(dirname(f), next))
          continue
        }
        let target = join(dirname(f), next)
        if (existsSync(target) && norm(target) !== norm(f))
          target = await uniquePath(dirname(f), next)
        markSelf([f, target])
        const r = await renamePath(f, basename(target))
        ctx.touched.add(f)
        ctx.touched.add(r)
        out.push(r)
      }
      ctx.files = out
      return { message: (dry ? '名前を変えます\n' : '名前を変えました\n') + shown.join('\n') }
    }
    case 'zip': {
      need(ctx.files)
      const dest = resolveDir(s.dest, ctx)
      if (dry)
        return { message: `${ctx.files.length} 件を zip にします${dest ? `（${dest}）` : ''}` }
      let zip = await compressPaths(ctx.files)
      markSelf([zip])
      if (dest) {
        await fs.mkdir(dest, { recursive: true })
        ;[zip] = await movePaths([zip], dest)
        markSelf([zip])
      }
      ctx.touched.add(zip)
      ctx.files = [zip]
      return { message: `${basename(zip)} を作りました` }
    }
    case 'pdf': {
      need(ctx.files)
      const out: string[] = []
      const notes: string[] = []
      for (const f of ctx.files) {
        const kind = pdfKindOf(extname(f).slice(1).toLowerCase())
        if (!kind || kind === 'html') {
          notes.push(`${basename(f)}: PDF にできない形式`)
          continue
        }
        const outDir = resolveDir(s.dest, ctx) || dirname(f)
        const target = join(outDir, `${basename(f, extname(f))}.pdf`)
        if (s.skipIfNewer) {
          const [a, b] = await Promise.all([
            fs.stat(f).catch(() => null),
            fs.stat(target).catch(() => null)
          ])
          if (a && b && b.mtimeMs >= a.mtimeMs) {
            notes.push(`${basename(f)}: PDF の方が新しいため飛ばしました`)
            continue
          }
        }
        if (dry) {
          out.push(target)
          continue
        }
        markSelf([target])
        const r = await convertToPdf(f, { outDir, overwrite: true, engine: 'auto' })
        markSelf([r.output])
        ctx.touched.add(r.output)
        out.push(r.output)
      }
      ctx.files = out
      const head = `${out.length} 件を PDF ${dry ? 'にします' : 'にしました'}`
      if (!out.length) throw new SkipError(notes.join('\n') || '変換するファイルがありません')
      return { message: [head, ...notes.slice(0, 3)].join('\n') }
    }
    case 'trash': {
      need(ctx.files)
      if (dry) return { message: `${ctx.files.length} 件をごみ箱に移します` }
      markSelf(ctx.files)
      await trashPaths(ctx.files)
      ctx.files.forEach((p) => ctx.touched.add(p))
      const n = ctx.files.length
      ctx.files = []
      return { message: `${n} 件をごみ箱に移しました` }
    }
    case 'open': {
      if (s.what === 'folder') {
        const dir = ctx.newFolder ?? baseDir(ctx)
        if (!dir) throw new SkipError('表示するフォルダがありません')
        if (dry) return { message: `${dir} を表示します` }
        if (!ctx.newFolder && ctx.files[0] && existsSync(ctx.files[0]))
          shell.showItemInFolder(ctx.files[0])
        else await shell.openPath(dir)
        return { message: `${dir} を表示しました` }
      }
      need(ctx.files)
      const list = ctx.files.slice(0, 10)
      const more = ctx.files.length - list.length
      if (dry)
        return {
          message: `${list.length} 件を開きます${more ? `（多すぎるため残り ${more} 件は開きません）` : ''}`
        }
      const errs: string[] = []
      for (const f of list) {
        const e = await shell.openPath(f)
        if (e) errs.push(`${basename(f)}: ${e}`)
      }
      if (errs.length === list.length) throw new Error(errs.slice(0, 3).join('\n'))
      return {
        message:
          `${list.length - errs.length} 件を開きました` +
          (more ? `（多すぎるため残り ${more} 件は開いていません）` : '') +
          (errs.length ? `\n${errs.slice(0, 3).join('\n')}` : '')
      }
    }
    case 'mkdir': {
      const parent = resolveDir(s.parent, ctx) || baseDir(ctx) || homedir()
      const name = fillTemplate(s.name.trim() || '{{date}}', vars(ctx))
        .replace(/[:*?"<>|]/g, '_')
        .trim()
      if (!name) throw new Error('フォルダの名前を指定してください')
      const dir = join(parent, name)
      const had = existsSync(dir)
      ctx.newFolder = dir
      if (dry)
        return { message: had ? `${dir} はもうあるので、そのまま使います` : `${dir} を作ります` }
      if (!had) {
        markSelfTree(dir, 15_000)
        await fs.mkdir(dir, { recursive: true })
        ctx.touched.add(dir)
      }
      return { message: had ? `${dir} はもうあったので、そのまま使います` : `${dir} を作りました` }
    }
    case 'sort': {
      need(ctx.files)
      const root = resolveDir(s.dest, ctx) || baseDir(ctx)
      if (!root) throw new Error('仕分け先のフォルダを指定してください')
      const groups = new Map<string, string[]>()
      for (const f of ctx.files) {
        const sub = await sortFolderOf(f, s.by)
        if (norm(dirname(f)) === norm(join(root, sub))) continue // もう仕分け済み
        groups.set(sub, [...(groups.get(sub) ?? []), f])
      }
      if (!groups.size) throw new SkipError('仕分けるファイルがありません（すべて仕分け済み）')
      const lines = [...groups].map(([sub, l]) => `${sub}: ${l.length} 件`)
      if (dry) {
        ctx.files = [...groups].flatMap(([sub, l]) => l.map((f) => join(root, sub, basename(f))))
        return {
          message: `${groups.size} 個のフォルダに仕分けます\n${lines.slice(0, 6).join('\n')}`
        }
      }
      const out: string[] = []
      for (const [sub, l] of groups) {
        const dest = join(root, sub)
        await fs.mkdir(dest, { recursive: true })
        markSelf(l)
        const moved = await movePaths(l, dest)
        markSelf(moved)
        l.forEach((p) => ctx.touched.add(p))
        moved.forEach((p) => ctx.touched.add(p))
        out.push(...moved)
      }
      ctx.files = out
      return {
        message: `${groups.size} 個のフォルダに仕分けました\n${lines.slice(0, 6).join('\n')}`
      }
    }
    case 'cleanEmpty': {
      const root = resolveDir(s.dest, ctx) || baseDir(ctx)
      if (!root || !existsSync(root)) throw new Error('片付けるフォルダが見つかりません')
      const empty = await emptyFolders(root)
      if (!empty.length) throw new SkipError('空のフォルダはありませんでした')
      const shown = empty.slice(0, 5).map((d) => relative(root, d) || basename(d))
      if (dry)
        return {
          message: `${empty.length} 個の空のフォルダをごみ箱に移します\n${shown.join('\n')}`
        }
      markSelf(empty)
      await trashPaths(empty)
      return {
        message: `${empty.length} 個の空のフォルダをごみ箱に移しました\n${shown.join('\n')}`
      }
    }
    case 'unzip': {
      need(ctx.files)
      const archives = ctx.files.filter((f) => isArchive(f))
      if (!archives.length) throw new SkipError('展開できる圧縮ファイルがありません')
      const dest = resolveDir(s.dest, ctx)
      if (dry)
        return {
          message:
            `${archives.length} 件を展開します${dest ? `（${dest}）` : ''}` +
            (s.trashAfter ? '・元の圧縮ファイルはごみ箱へ' : '')
        }
      const out: string[] = []
      for (const a of archives) {
        markSelfTree(dirname(a), 30_000)
        let dir = await extractArchive(a)
        if (dest) {
          await fs.mkdir(dest, { recursive: true })
          ;[dir] = await movePaths([dir], dest)
        }
        ctx.touched.add(dir)
        out.push(dir)
        if (s.trashAfter) {
          markSelf([a])
          await trashPaths([a])
        }
      }
      ctx.files = out
      return {
        message: `${out.length} 件を展開しました\n${out
          .slice(0, 3)
          .map((d) => basename(d))
          .join(', ')}`
      }
    }
    case 'newDoc': {
      const dir = resolveDir(s.dir, ctx) || baseDir(ctx) || homedir()
      const name = fillTemplate(s.name.trim() || '新規ファイル_{{date}}', vars(ctx))
      const images = s.withImages
        ? ctx.files.filter((f) => /\.(png|jpe?g|gif|bmp)$/i.test(f)).slice(0, 200)
        : []
      const kindLabel = { word: 'Word', excel: 'Excel', ppt: 'PowerPoint', text: 'テキスト' }[
        s.kind
      ]
      if (dry)
        return {
          message: `${dir} に ${kindLabel}「${name}」を作ります${images.length ? `（画像 ${images.length} 枚）` : ''}`
        }
      await fs.mkdir(dir, { recursive: true })
      let out: string
      if (s.kind === 'text') {
        const file = extname(name) ? name : `${name}.txt`
        out = await uniquePath(dir, file.replace(/[\\/:*?"<>|]/g, '_'))
        await fs.writeFile(out, '')
      } else if (s.kind === 'word')
        out = await createFile({
          kind: 'word',
          dir,
          fileName: name,
          title: '',
          body: '',
          pageCount: 1,
          images,
          imagePlacement: 'perPage',
          imageMaxWidth: 500
        })
      else if (s.kind === 'excel')
        out = await createFile({
          kind: 'excel',
          dir,
          fileName: name,
          sheets: [{ name: 'Sheet1' }],
          headers: '',
          freezeHeader: false,
          images,
          imageSheet: 0
        })
      else
        out = await createFile({
          kind: 'ppt',
          dir,
          fileName: name,
          layout: '16x9',
          slides: [{ title: '' }],
          images,
          imagePlacement: 'newSlides'
        })
      markSelf([out])
      ctx.touched.add(out)
      ctx.files = [out]
      return {
        message: `${basename(out)} を作りました${images.length ? `（画像 ${images.length} 枚）` : ''}`
      }
    }
    case 'list': {
      need(ctx.files)
      const dir = resolveDir(s.dir, ctx) || baseDir(ctx) || homedir()
      const name = fillTemplate(s.name.trim() || 'ファイル一覧_{{date}}', vars(ctx)).replace(
        /[\\/:*?"<>|]/g,
        '_'
      )
      if (dry)
        return {
          message: `${ctx.files.length} 件の一覧を ${dir} に ${name}.${s.format} として書き出します`
        }
      const rows = await Promise.all(
        ctx.files.map(async (f) => {
          const st = await fs.stat(f).catch(() => null)
          const d = st ? new Date(st.mtimeMs) : null
          return {
            name: basename(f),
            folder: dirname(f),
            kb: st ? (st.size / 1024).toFixed(1) : '',
            at: d ? `${dateVars(d).date} ${pad(d.getHours())}:${pad(d.getMinutes())}` : ''
          }
        })
      )
      const csv = (v: string): string => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
      const text =
        s.format === 'csv'
          ? '﻿' +
            [
              '名前,フォルダ,サイズ(KB),更新日時',
              ...rows.map((r) => [r.name, r.folder, r.kb, r.at].map(csv).join(','))
            ].join('\r\n')
          : rows.map((r) => `${r.name}\t${r.kb} KB\t${r.at}\t${r.folder}`).join('\r\n')
      await fs.mkdir(dir, { recursive: true })
      const out = await uniquePath(dir, `${name}.${s.format}`)
      markSelf([out])
      await fs.writeFile(out, text, 'utf8')
      ctx.touched.add(out)
      return { message: `${rows.length} 件の一覧を ${basename(out)} に書き出しました` }
    }
    case 'aiFilter': {
      need(ctx.files)
      const sample = s.sample.trim() ? resolveDir(s.sample, ctx) : ''
      if (!sample && !s.query.trim()) throw new Error('探す内容か見本のファイルを指定してください')
      if (sample && !existsSync(sample))
        throw new Error(`見本のファイルが見つかりません: ${sample}`)
      const files = ctx.files.filter((f) => !sample || norm(f) !== norm(sample))
      if (!files.length) throw new SkipError('見本のほかに対象のファイルがありません')
      const tick = (): void => {
        if (ctx.ctl.cancelled) throw new Error('中止しました')
      }
      const target = sample
        ? (await fileVectors([sample])).vecs[0]
        : (await textVectors([s.query.trim()], 'query'))[0]
      const { vecs, reused } = await fileVectors(files, { onProgress: tick })
      const words = sample ? [] : s.query.toLowerCase().split(/\s+/).filter(Boolean)
      const scored = files
        .map((f, i) => {
          const name = basename(f).toLowerCase()
          const bonus = words.some((w) => name.includes(w)) ? 0.08 : 0
          return { f, score: similarity(vecs[i], target) + bonus }
        })
        .sort((a, b) => b.score - a.score)
      const top = scored[0].score
      const mean = scored.reduce((n, x) => n + x.score, 0) / scored.length
      const sd = Math.sqrt(scored.reduce((n, x) => n + (x.score - mean) ** 2, 0) / scored.length)
      const cut =
        s.strength === 'strict'
          ? top - 0.04
          : s.strength === 'normal'
            ? Math.min(top - 0.02, Math.max(top - 0.1, mean + 0.5 * sd))
            : Math.min(top - 0.02, mean)
      const kept =
        s.keep === 'top'
          ? scored.slice(0, Math.max(1, s.limit))
          : scored.filter((x) => x.score >= cut)
      ctx.files = kept.map((x) => x.f)
      const pct = (v: number): string => `${Math.round(Math.max(0, v) * 100)}%`
      const lines = kept.slice(0, 6).map((x) => `${basename(x.f)}（近さ ${pct(x.score)}）`)
      return {
        message:
          `${files.length} 件中 ${kept.length} 件を残しました` +
          (reused ? `（${reused} 件は索引・前回の結果を使用）` : '') +
          `\n${lines.join('\n')}`
      }
    }
    case 'aiSort': {
      need(ctx.files)
      const { root, groups, reused } = await aiSortGroups(s, ctx)
      if (!groups.size) throw new SkipError('仕分けるファイルがありません（すべて仕分け済み）')
      const lines = [...groups].map(
        ([sub, l]) =>
          `${sub}: ${l
            .slice(0, 3)
            .map((f) => basename(f))
            .join('、')}${l.length > 3 ? ` ほか ${l.length - 3} 件` : ''}`
      )
      const note = reused ? `（${reused} 件は索引・前回の結果を使用）` : ''
      if (dry) {
        ctx.files = [...groups].flatMap(([sub, l]) => l.map((f) => join(root, sub, basename(f))))
        return { message: `${groups.size} 個のフォルダに仕分けます${note}\n${lines.join('\n')}` }
      }
      const out: string[] = []
      for (const [sub, l] of groups) {
        const dest = join(root, sub)
        await fs.mkdir(dest, { recursive: true })
        markSelf(l)
        const moved = await movePaths(l, dest)
        markSelf(moved)
        l.forEach((p) => ctx.touched.add(p))
        moved.forEach((p) => ctx.touched.add(p))
        out.push(...moved)
      }
      ctx.files = out
      return { message: `${groups.size} 個のフォルダに仕分けました${note}\n${lines.join('\n')}` }
    }
    case 'aiSummary': {
      need(ctx.files)
      const docs = ctx.files.filter((f) => isIndexable(f))
      if (!docs.length) throw new SkipError('要約できる文書がありません（文書・テキストのみ）')
      const list = docs.slice(0, 30)
      const dir = resolveDir(s.dir, ctx) || baseDir(ctx) || homedir()
      const name = fillTemplate(s.name.trim() || '要約_{{date}}', vars(ctx)).replace(
        /[\\/:*?"<>|]/g,
        '_'
      )
      const more = docs.length > list.length ? `（多いので先頭 ${list.length} 件だけ）` : ''
      if (dry)
        return {
          message: `${list.length} 件を${s.each ? '1 件ずつ' : 'まとめて'}要約し、${dir} に ${name}.md として書き出します${more}`
        }
      const ac = new AbortController()
      const timer = setInterval(() => ctx.ctl.cancelled && ac.abort(), 500)
      const body = await summarizeForFlow(list, s.each, ac.signal).finally(() =>
        clearInterval(timer)
      )
      const d = new Date()
      const text =
        `# ${name}\n\n` +
        `- 作成: ${dateVars(d).date} ${pad(d.getHours())}:${pad(d.getMinutes())}（${ctx.wf.name}）\n` +
        `- 対象: ${list.map((f) => basename(f)).join('、')}\n\n${body}\n`
      await fs.mkdir(dir, { recursive: true })
      const out = await uniquePath(dir, `${name}.md`)
      markSelf([out])
      await fs.writeFile(out, text, 'utf8')
      ctx.touched.add(out)
      return { message: `${list.length} 件を要約して ${basename(out)} に書き出しました${more}` }
    }
    case 'gitCommit': {
      const root = repoOf(s, ctx)
      return withLock(`git:${norm(root)}`, async () => {
        const st = await gitStatus(root)
        if (!st.isRepo) throw new Error('git のリポジトリではありません')
        const changed = st.files ?? []
        let paths: string[] | 'all' = 'all'
        if (s.scope === 'files') {
          const want = new Set(
            [...ctx.files, ...ctx.removed, ...ctx.touched].map((p) =>
              relative(root, p).replace(/\\/g, '/').toLowerCase()
            )
          )
          paths = changed
            .flatMap((f) => (f.from ? [f.path, f.from] : [f.path]))
            .filter((p) => want.has(p.toLowerCase()))
        }
        const n = paths === 'all' ? changed.length : paths.length
        if (!n) throw new SkipError('記録する変更がありません')
        const msg = fillTemplate(s.message.trim() || 'auto: {{names}}', vars(ctx))
        if (dry) return { message: `${n} 件を「${msg}」として記録します（${basename(root)}）` }
        await gitCommit(root, msg, paths)
        return { message: `${n} 件を記録しました: ${msg}` }
      })
    }
    case 'gitPush': {
      const root = repoOf(s, ctx)
      if (dry) return { message: `${basename(root)} をプッシュします` }
      return withLock(`git:${norm(root)}`, async () => ({ message: await gitPush(root) }))
    }
    case 'gitPull': {
      const root = repoOf(s, ctx)
      if (dry) return { message: `${basename(root)} をプルします` }
      markSelfTree(root, 15_000)
      return withLock(`git:${norm(root)}`, async () => ({ message: await gitPull(root) }))
    }
    case 'command': {
      const cmd = fillTemplate(s.command, vars(ctx)).trim()
      if (!cmd) throw new Error('コマンドを入力してください')
      const cwd =
        resolveDir(s.cwd, ctx) ||
        ctx.project ||
        ctx.folder?.path ||
        (ctx.files[0] ? dirname(ctx.files[0]) : homedir())
      if (dry) return { message: `${cwd} で実行します: ${cmd}` }
      return { message: await runCommand(cmd, cwd, ctx) }
    }
    case 'notify': {
      const v = vars(ctx)
      const title = fillTemplate(s.title || ctx.wf.name, v)
      const body = fillTemplate(s.body, v)
      if (dry) return { message: `通知: ${title}${body ? ` - ${body}` : ''}` }
      notify({ kind: 'success', title, body, onClick: () => openApp(ctx.run.id) })
      return { message: `通知しました: ${title}` }
    }
    case 'recipe':
      return runRecipe(s, ctx)
    case 'parallel':
      return runParallel(s, ctx)
  }
}

/** 並列ブロック: レーンを同時に進める */
async function runParallel(
  s: Extract<Step, { type: 'parallel' }>,
  ctx: RunCtx
): Promise<StepResult> {
  const lanes = s.lanes.filter((l) => l.length)
  if (!lanes.length) return { message: 'レーンに手順がありません' }
  const jobs = lanes.map((steps, i) => {
    const c: RunCtx = { ...ctx, files: [...ctx.files], removed: [...ctx.removed], lane: i + 1 }
    return runSteps(steps, c, false).then((st) => ({ st, c, i }))
  })
  if (s.join === 'all') {
    const res = await Promise.all(jobs)
    const bad = res.filter((r) => r.st === 'error')
    if (bad.length) throw new Error(`レーン ${bad.map((b) => b.i + 1).join('・')} が失敗しました`)
    if (res.some((r) => r.st === 'stop')) return { message: 'レーンが止められました', halt: true }
    const files = [...new Set(res.filter((r) => r.st === 'ok').flatMap((r) => r.c.files))]
    ctx.files = files
    ctx.project = res.find((r) => r.c.project)?.c.project ?? ctx.project
    return { message: `${res.length} レーンがすべて終わりました` }
  }
  // どれか 1 つ成功したら次へ (ほかのレーンはそのまま続ける)
  const first = await new Promise<{ c: RunCtx; i: number } | null>((res) => {
    let left = jobs.length
    for (const j of jobs)
      void j.then((r) => {
        if (r.st === 'ok') res(r)
        else if (--left === 0) res(null)
      })
  })
  if (!first) throw new Error('どのレーンも成功しませんでした')
  ctx.files = first.c.files
  ctx.project = first.c.project ?? ctx.project
  return { message: `レーン ${first.i + 1} が先に終わったので次へ進みます` }
}

type Outcome = 'ok' | 'skipped' | 'stop' | 'error'

/** 手順を順に実行する (一番上の流れ、または並列のレーンの中) */
async function runSteps(steps: Step[], ctx: RunCtx, top: boolean, start = 0): Promise<Outcome> {
  const run = ctx.run
  for (let i = start; i < steps.length; i++) {
    const s = steps[i]
    if (ctx.ctl.cancelled) return 'stop'
    const label = STEP_INFO[s.type].label
    const base = { stepId: s.id, index: top ? i : undefined, lane: ctx.lane }
    if (top) {
      run.snaps = run.snaps ?? {}
      run.snaps[i] = {
        files: ctx.files.slice(0, 200),
        removed: ctx.removed.slice(0, 200),
        inputs: ctx.inputs
      }
      ctx.outDirs = allSteps(steps.slice(i + 1)).flatMap((x) =>
        x.type === 'pdf' && x.dest ? [resolveDir(x.dest, ctx)] : []
      )
    }
    // ステップ実行: 1 つずつ止まる (並列ブロック自体では止まらず、中で止まる)
    if (ctx.ctl.stepMode && s.type !== 'parallel') {
      const d = await waitGate(ctx, {
        kind: 'step',
        label,
        message: `次は「${label}」${ctx.lane ? `（レーン ${ctx.lane}）` : ''}です。対象 ${ctx.files.length} 件`,
        stepId: s.id
      })
      if (d === 'stop') {
        run.steps.push({ ...base, label, status: 'skipped', message: 'ここで止めました', ms: 0 })
        return 'stop'
      }
      if (d === 'all') ctx.ctl.stepMode = false
    }
    // 自動で動くときは、危険な手順の前に承認を挟む
    if (ctx.auto && !ctx.dry && ctx.wf.guard !== false && DANGER_STEPS.includes(s.type)) {
      const d = await waitGate(ctx, {
        kind: 'guard',
        label,
        message: `自動で実行中です。「${label}」を実行してよいですか？（${STEP_INFO[s.type].perm ?? ''}）`,
        stepId: s.id
      })
      if (d === 'stop') {
        run.steps.push({
          ...base,
          label,
          status: 'skipped',
          message: '承認されなかったため止めました',
          ms: 0
        })
        return 'stop'
      }
    }
    const t0 = Date.now()
    const before = ctx.files.join('|')
    try {
      const r = await execStep(s, ctx)
      // 対象のファイルが変わった手順 (絞り込み・移動など) は、渡した先を残す (画面で見られるように)
      const changed =
        s.type === 'filter' || s.type === 'aiFilter' || s.type === 'pick'
          ? true
          : ctx.files.join('|') !== before
      const log: RunStepLog = {
        ...base,
        label,
        status: r.stop || r.halt ? 'skipped' : 'ok',
        message: r.message,
        ms: Date.now() - t0,
        ...(changed && !r.stop && !r.halt
          ? { files: ctx.files.slice(0, FILES_IN_LOG), fileCount: ctx.files.length }
          : {})
      }
      run.steps.push(log)
      pushRuns()
      if (r.stop) return 'skipped'
      if (r.halt) return 'stop'
    } catch (e) {
      const skip = e instanceof SkipError
      run.steps.push({
        ...base,
        label,
        status: skip ? 'skipped' : 'error',
        message: e instanceof Error ? e.message : String(e),
        ms: Date.now() - t0
      })
      pushRuns()
      return skip ? 'skipped' : 'error'
    }
  }
  return 'ok'
}

/* ---------------- 実行 ---------------- */

const recent = new Map<string, number[]>()
const RATE_LIMIT = 20

async function runWorkflow(w: Workflow, input: StartInput): Promise<WorkflowRun> {
  const dry = !!input.dry
  const run: WorkflowRun = {
    id: newId(),
    workflowId: w.id,
    name: w.name,
    cause: input.cause,
    dryRun: dry,
    stepMode: !!input.stepMode,
    startedAt: Date.now(),
    status: 'running',
    steps: [],
    files: [...input.files, ...input.removed].slice(0, 20),
    gates: [],
    snaps: {}
  }
  // 回数の上限 (1 分に 20 回まで)
  if (!dry) {
    const now = Date.now()
    const list = (recent.get(w.id) ?? []).filter((t) => now - t < 60_000)
    if (list.length >= RATE_LIMIT) {
      run.status = 'error'
      run.endedAt = now
      run.steps.push({
        label: '回数の上限',
        status: 'error',
        message:
          '1 分に 20 回を超えたため止めました。手順がファイルを変え続けていないか確かめてください',
        ms: 0
      })
      runs.unshift(run)
      pushRuns()
      saveRunsSoon()
      return run
    }
    list.push(now)
    recent.set(w.id, list)
  }

  runs.unshift(run)
  runs.length = Math.min(runs.length, MAX_RUNS)
  running.add(w.id)
  pushRuns()

  const t = w.trigger
  const ctx: RunCtx = {
    wf: w,
    run,
    ctl: { cancelled: false, stepMode: !!input.stepMode },
    files: input.files,
    removed: input.removed,
    touched: new Set(),
    dry,
    auto: input.auto,
    inputs: input.inputs ?? {},
    folder: input.folderPath
      ? { id: '', path: input.folderPath }
      : folderOf('folderId' in t ? t.folderId : undefined),
    outDirs: []
  }
  activeRuns.set(run.id, ctx)
  run.steps.push({ label: 'きっかけ', status: 'ok', message: input.cause, ms: 0 })
  let outcome: Outcome
  try {
    outcome = await runSteps(w.steps, ctx, true, input.startIndex ?? 0)
  } catch (e) {
    run.steps.push({
      label: 'エラー',
      status: 'error',
      message: e instanceof Error ? e.message : String(e),
      ms: 0
    })
    outcome = 'error'
  } finally {
    activeRuns.delete(run.id)
    running.delete(w.id)
  }
  if (outcome === 'ok') {
    run.result = ctx.files.slice(0, FILES_IN_LOG)
    run.resultCount = ctx.files.length
  }
  run.status = { ok: 'ok', skipped: 'skipped', stop: 'stopped', error: 'error' }[outcome] as
    'ok' | 'skipped' | 'stopped' | 'error'
  run.gates = []
  run.endedAt = Date.now()
  pushRuns()
  saveRunsSoon()
  if (outcome === 'error' && !dry)
    notify({
      kind: 'error',
      title: `「${w.name}」が失敗しました`,
      body: run.steps.at(-1)?.message.slice(0, 200) ?? '',
      onClick: () => openApp(run.id)
    })
  // 実行中に溜まった変化があれば続けて処理
  if (pending.get(w.id)?.files.size) schedule(w.id, 1000)
  return run
}

/* ---------------- 画面からの操作 ---------------- */

function cleanSteps(steps: unknown, depth = 0): Step[] {
  return arr<Step>(steps)
    .filter((s) => s && typeof s.type === 'string' && s.type in STEP_INFO)
    .filter((s) => depth === 0 || s.type !== 'parallel')
    .map((s) =>
      s.type === 'parallel'
        ? { ...s, id: s.id || newId(), lanes: arr<Step[]>(s.lanes).map((l) => cleanSteps(l, 1)) }
        : { ...s, id: s.id || newId() }
    )
}

function cleanWorkflow(w: Workflow): Workflow {
  return {
    id: String(w.id || newId()),
    name: String(w.name || '名前のないワークフロー').slice(0, 100),
    enabled: !!w.enabled,
    version: 1,
    trigger: w.trigger,
    steps: cleanSteps(w.steps),
    guard: w.guard !== false,
    updatedAt: Date.now()
  }
}

export async function saveWorkflow(w: Workflow): Promise<WorkflowState> {
  const c = cleanWorkflow(w)
  const i = data.workflows.findIndex((x) => x.id === c.id)
  if (i >= 0) data.workflows[i] = c
  else data.workflows.push(c)
  pending.delete(c.id)
  await saveData()
  reconcileWatchers()
  pushState()
  return getState()
}

export async function deleteWorkflow(id: string): Promise<WorkflowState> {
  data.workflows = data.workflows.filter((w) => w.id !== id)
  pending.delete(id)
  await saveData()
  reconcileWatchers()
  pushState()
  return getState()
}

export async function setEnabled(id: string, on: boolean): Promise<WorkflowState> {
  const w = data.workflows.find((x) => x.id === id)
  if (w) {
    w.enabled = on
    if (!on) pending.delete(id)
  }
  await saveData()
  reconcileWatchers()
  pushState()
  return getState()
}

export async function saveFolders(folders: WatchFolder[]): Promise<WorkflowState> {
  data.folders = folders
    .filter((f) => f && typeof f.path === 'string' && f.path)
    .map((f) => ({ id: f.id || newId(), path: f.path, paused: !!f.paused, catchUp: !!f.catchUp }))
  await saveData()
  reconcileWatchers()
  pushState()
  return getState()
}

/** 手動で実行する。終わるまで待たずに、始めた実行を返す */
export async function runNow(id: string, o: RunOptions = {}): Promise<WorkflowRun> {
  const saved = data.workflows.find((x) => x.id === id)
  if (!saved) throw new Error('ワークフローが見つかりません')
  // その場で選んだ出力先は、この実行だけに使う (保存はしない)
  const w =
    o.dests || o.fields
      ? { ...saved, steps: withFields(withDests(saved.steps, o.dests), o.fields) }
      : saved
  const t = w.trigger
  const label = o.dry ? '試しに実行' : o.stepMode ? 'ステップ実行' : '手動で実行'
  let p: Promise<WorkflowRun>
  if (o.folder || o.files?.length) p = runFromFolder(w, label, { ...o, auto: false })
  else if (t.type === 'file') {
    // ファイルの変化がきっかけのものは、フォルダの最近のファイルで試す
    const f = folderOf(t.folderId)
    if (!f) throw new Error('監視フォルダを選んでください')
    const files = await recentMatching(t, f.path, 20)
    p = runWorkflow(w, {
      ...o,
      files,
      removed: [],
      cause: `${label}（最近のファイル ${files.length} 件）`,
      auto: false
    })
  } else p = runFromFolder(w, label, { ...o, auto: false })
  return startedRun(p)
}

/** 実行が始まったら (履歴に載ったら) すぐ返す */
async function startedRun(p: Promise<WorkflowRun>): Promise<WorkflowRun> {
  const before = runs[0]
  const done = p.then((r) => ({ r }))
  for (let i = 0; i < 100; i++) {
    if (runs[0] && runs[0] !== before) return runs[0]
    const x = await Promise.race([done, sleep(20).then(() => null)])
    if (x) return x.r
  }
  return (await done).r
}

/** 前の実行で渡したものを使って、index 番目の手順から実行し直す */
export async function rerunFrom(
  runId: string,
  index: number,
  stepMode = false
): Promise<WorkflowRun> {
  const prev = runs.find((r) => r.id === runId)
  if (!prev) throw new Error('実行の記録が見つかりません')
  const w = data.workflows.find((x) => x.id === prev.workflowId)
  if (!w) throw new Error('ワークフローが見つかりません')
  const snap = prev.snaps?.[index]
  if (!snap || index >= w.steps.length)
    throw new Error('この手順からは再実行できません（手順が変わったか、記録がありません）')
  const files = snap.files.filter((f) => existsSync(f))
  const gone = snap.files.length - files.length
  const label = STEP_INFO[w.steps[index].type].label
  return startedRun(
    runWorkflow(w, {
      files,
      removed: snap.removed,
      inputs: snap.inputs,
      cause: `「${label}」から再実行${gone ? `（${gone} 件は見つからないため除外）` : ''}`,
      auto: false,
      stepMode,
      startIndex: index
    })
  )
}

/** フォルダの中で、きっかけの絞り込みに当てはまる最近のファイル */
async function recentMatching(
  t: Extract<Trigger, { type: 'file' }>,
  root: string,
  limit: number,
  since = 0
): Promise<string[]> {
  const found: { p: string; m: number }[] = []
  let seen = 0
  async function walk(d: string, depth: number): Promise<void> {
    if (seen > 5000 || depth > 8) return
    const list = await fs.readdir(d, { withFileTypes: true }).catch(() => [])
    for (const e of list) {
      seen++
      const p = join(d, e.name)
      if (ignored(p)) continue
      if (e.isDirectory()) {
        if (t.subfolders) await walk(p, depth + 1)
      } else if (matchesTrigger(t, root, p)) {
        const st = await fs.stat(p).catch(() => null)
        if (st && st.mtimeMs > since) found.push({ p, m: st.mtimeMs })
      }
    }
  }
  await walk(root, 0)
  return found
    .sort((a, b) => b.m - a.m)
    .slice(0, limit)
    .map((x) => x.p)
}

/* ---------------- レシピ ---------------- */

function cleanRecipe(r: Recipe): Recipe {
  const list = (v: unknown): string[] =>
    arr<string>(v)
      .map((s) => String(s).trim())
      .filter(Boolean)
  return {
    id: String(r.id || newId()),
    name: String(r.name || '名前のないレシピ').slice(0, 100),
    description: String(r.description ?? ''),
    base: ['python', 'app', 'empty'].includes(r.base) ? r.base : 'empty',
    python: String(r.python || '3.12'),
    layout: r.layout === 'lib' ? 'lib' : 'app',
    template: r.template || 'vite-react-ts',
    manager: r.manager || 'npm',
    packages: list(r.packages),
    devPackages: list(r.devPackages),
    files: arr<{ path: string; content: string }>(r.files)
      .filter((f) => f && String(f.path ?? '').trim())
      .map((f) => ({ path: String(f.path).trim(), content: String(f.content ?? '') })),
    git: {
      init: !!r.git?.init,
      firstCommit: !!r.git?.firstCommit,
      remoteUrl: String(r.git?.remoteUrl ?? '')
    },
    devcontainer: !!r.devcontainer,
    commands: list(r.commands),
    updatedAt: Date.now()
  }
}

export async function saveRecipe(r: Recipe): Promise<WorkflowState> {
  const c = cleanRecipe(r)
  const i = data.recipes.findIndex((x) => x.id === c.id)
  if (i >= 0) data.recipes[i] = c
  else data.recipes.push(c)
  await saveData()
  pushState()
  return getState()
}

export async function deleteRecipe(id: string): Promise<WorkflowState> {
  data.recipes = data.recipes.filter((r) => r.id !== id)
  await saveData()
  pushState()
  return getState()
}

export function exportRecipe(id: string): RecipeExport {
  const r = data.recipes.find((x) => x.id === id)
  if (!r) throw new Error('レシピが見つかりません')
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { id: _id, updatedAt: _u, ...recipe } = r
  return { format: 'filehub-recipe', version: 1, recipe }
}

export async function importRecipe(x: RecipeExport): Promise<Recipe> {
  if (x?.format !== 'filehub-recipe' || !x.recipe)
    throw new Error('File Hub のレシピのファイルではありません')
  const r = cleanRecipe({ ...x.recipe, id: newId(), updatedAt: Date.now() } as Recipe)
  await saveRecipe(r)
  return r
}

/* ---------------- 共有 ---------------- */

export function exportWorkflow(id: string): WorkflowExport {
  const w = data.workflows.find((x) => x.id === id)
  if (!w) throw new Error('ワークフローが見つかりません')
  const { name, version, trigger, steps, guard } = w
  const t = trigger
  const used = new Set(allSteps(steps).flatMap((s) => (s.type === 'recipe' ? [s.recipeId] : [])))
  return {
    format: 'filehub-flow',
    version: 1,
    workflow: { name, version, trigger, steps, guard },
    folderPath: 'folderId' in t ? folderOf(t.folderId)?.path : undefined,
    recipes: data.recipes.filter((r) => used.has(r.id))
  }
}

export async function importWorkflow(x: WorkflowExport): Promise<Workflow> {
  if (x?.format !== 'filehub-flow' || !x.workflow?.trigger || !Array.isArray(x.workflow.steps))
    throw new Error('File Hub のワークフローのファイルではありません')
  const trigger = { ...x.workflow.trigger } as Trigger
  // 監視フォルダは、同じパスがあればそれを使い、無ければ未選択にする
  if ('folderId' in trigger) {
    const same = x.folderPath
      ? data.folders.find((f) => norm(f.path) === norm(x.folderPath!))
      : undefined
    ;(trigger as { folderId?: string }).folderId = same?.id ?? ''
  }
  // 一緒に入っていたレシピは新しい id で取り込む
  const map = new Map<string, string>()
  for (const r of arr<Recipe>(x.recipes)) {
    const c = cleanRecipe({ ...r, id: newId() })
    data.recipes.push(c)
    map.set(r.id, c.id)
  }
  const remap = (steps: Step[]): Step[] =>
    steps.map((s) =>
      s.type === 'recipe'
        ? { ...s, recipeId: map.get(s.recipeId) ?? s.recipeId }
        : s.type === 'parallel'
          ? { ...s, lanes: s.lanes.map(remap) }
          : s
    )
  const w = cleanWorkflow({
    ...x.workflow,
    steps: remap(x.workflow.steps),
    id: newId(),
    // 読み込んだものは、内容を確かめてからオンにする
    enabled: false,
    trigger,
    updatedAt: Date.now()
  } as Workflow)
  await saveWorkflow(w)
  return w
}

/* ---------------- 起動・終了 ---------------- */

let activeTimer: NodeJS.Timeout | null = null

export async function startWorkflows(): Promise<void> {
  await loadAll()
  started = true
  reconcileWatchers()
  clock = setInterval(tick, 20_000)
  activeTimer = setInterval(() => void saveData().catch(() => {}), 60_000)
  const since = data.lastActive ?? 0
  setTimeout(() => {
    for (const w of data.workflows) {
      if (!w.enabled) continue
      const t = w.trigger
      // アプリ起動時のきっかけ
      if (t.type === 'appStart') void runFromFolder(w, 'アプリ起動時')
      // 閉じていて逃した予定
      if (t.type === 'schedule' && missedSchedule(t, since)) {
        lastTick.set(w.id, Date.now())
        void runFromFolder(w, '閉じていた間の予定（起動時に 1 回）')
      }
      // 閉じていた間のファイルの変化 (フォルダの設定でオンのとき)
      if (t.type === 'file' && since && t.events.some((e) => e !== 'remove')) {
        const f = folderOf(t.folderId)
        if (!f?.catchUp || f.paused) continue
        void recentMatching(t, f.path, 200, since).then((files) => {
          if (files.length)
            void runWorkflow(w, {
              files,
              removed: [],
              cause: `閉じていた間に変わった ${files.length} 件`,
              auto: true
            })
        })
      }
    }
  }, 3000)
}

export async function stopWorkflows(): Promise<void> {
  if (!started) return
  started = false
  reconcileWatchers()
  if (clock) clearInterval(clock)
  if (activeTimer) clearInterval(activeTimer)
  for (const p of pending.values()) if (p.timer) clearTimeout(p.timer)
  pending.clear()
  for (const id of activeRuns.keys()) cancelRun(id)
  await saveData().catch(() => {})
  await fs.writeFile(runsFile(), JSON.stringify(runs.slice(0, MAX_RUNS)), 'utf8').catch(() => {})
}
