/**
 * ワークフローの実行エンジン。アプリを開いている間だけ動く。
 * 監視フォルダの変化・時刻・手動などのきっかけで、手順を上から順に実行する
 */
import { app, BrowserWindow, Notification } from 'electron'
import { spawn } from 'child_process'
import { watch, existsSync, promises as fs, type FSWatcher } from 'fs'
import { homedir } from 'os'
import { basename, dirname, extname, join, relative, resolve, sep } from 'path'
import {
  copyPaths,
  compressPaths,
  movePaths,
  renamePath,
  trashPaths,
  uniquePath
} from './fileManage'
import { convertToPdf } from './pdfConvert'
import { gitCommit, gitPull, gitPush, gitStatus } from './git'
import { pdfKindOf } from '../shared/pdf'
import {
  COND_FIELDS,
  fillTemplate,
  isGroup,
  kindOfExt,
  STEP_INFO,
  type CondGroup,
  type CondRule,
  type FileEvent,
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
  /** 最後に動いていた時刻 (起動時の取りこぼし処理に使う) */
  lastActive?: number
}

const dataFile = (): string => join(app.getPath('userData'), 'workflows.json')
const runsFile = (): string => join(app.getPath('userData'), 'workflow-runs.json')
const MAX_RUNS = 300

let data: Saved = { folders: [], workflows: [] }
let runs: WorkflowRun[] = []
let started = false

async function loadAll(): Promise<void> {
  try {
    const v = JSON.parse(await fs.readFile(dataFile(), 'utf8')) as Partial<Saved>
    data = {
      folders: Array.isArray(v.folders) ? v.folders : [],
      workflows: Array.isArray(v.workflows) ? v.workflows : [],
      lastActive: typeof v.lastActive === 'number' ? v.lastActive : undefined
    }
  } catch {
    data = { folders: [], workflows: [] }
  }
  try {
    const v = JSON.parse(await fs.readFile(runsFile(), 'utf8'))
    runs = Array.isArray(v) ? v : []
    // 前回終了時に動いていたものは中断扱い
    for (const r of runs)
      if (r.status === 'running') {
        r.status = 'error'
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
    if (!w.isDestroyed()) w.webContents.send(channel, payload)
}

export function getState(): WorkflowState {
  return { folders: data.folders, workflows: data.workflows, watching: [...watchers.keys()] }
}
const pushState = (): void => broadcast('wf:state', getState())
const pushRuns = (): void => broadcast('wf:runs', runs.slice(0, 100))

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
function markSelf(paths: string[]): void {
  const until = Date.now() + 8000
  for (const p of paths) selfTouched.set(norm(p), until)
}
function isSelf(p: string): boolean {
  const t = selfTouched.get(norm(p))
  if (t === undefined) return false
  if (t < Date.now()) {
    selfTouched.delete(norm(p))
    return false
  }
  return true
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
      w.on('change', (type, name) => onFsEvent(f.id, String(type), String(name ?? '')))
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
    dry: false
  })
}

/* ---------------- 時刻・間隔 ---------------- */

let clock: NodeJS.Timeout | null = null
const lastTick = new Map<string, number>()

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
        void runFromFolder(w, `${t.minutes} 分ごと`)
      }
    } else {
      const hm = `${pad(now.getHours())}:${pad(now.getMinutes())}`
      if (hm === t.time && Date.now() - last > 61_000) {
        lastTick.set(w.id, Date.now())
        void runFromFolder(w, `毎日 ${t.time}`)
      }
    }
  }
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

async function runFromFolder(w: Workflow, cause: string, dry = false): Promise<WorkflowRun> {
  const t = w.trigger
  const files = t.type === 'file' ? [] : await filesIn(t.folderId)
  return runWorkflow(w, { files, removed: [], cause, dry })
}

/* ---------------- 条件 ---------------- */

interface Verdict {
  ok: boolean
  why?: string
}

function ruleLabel(r: CondRule): string {
  const f = COND_FIELDS.find((x) => x.id === r.field)
  const op = f?.ops.find((o) => o.id === r.op)?.label ?? ''
  if (r.field === 'closed') return 'アプリで開いている'
  if (r.field === 'newer') return `${r.value || 'pdf'} の方が新しい`
  return `${f?.label ?? r.field} ${r.value} ${op} に当てはまらない`
}

const WEEK = ['日', '月', '火', '水', '木', '金', '土']

async function evalRule(r: CondRule, file: string | null, ctx: RunCtx): Promise<boolean> {
  const list = r.value
    .split(/[,、\s]+/)
    .map((s) => s.trim().toLowerCase().replace(/^\./, ''))
    .filter(Boolean)
  const neg = r.op === 'not'
  if (r.field === 'weekday') {
    const d = WEEK[new Date().getDay()]
    return list.includes(d) !== neg
  }
  if (r.field === 'hour') {
    const h = new Date().getHours()
    const v = Number(r.value)
    return r.op === 'gt' ? h >= v : h < v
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

/* ---------------- 手順の実行 ---------------- */

interface RunInput {
  files: string[]
  removed: string[]
  cause: string
  dry: boolean
}

interface RunCtx {
  wf: Workflow
  files: string[]
  removed: string[]
  /** 動かした・作ったファイル (git の対象に含める) */
  touched: Set<string>
  dry: boolean
  folder?: WatchFolder
  /** 後の手順で使う出力先 (「出力より新しい」の判定用) */
  outDirs: string[]
}

interface StepResult {
  message: string
  stop?: boolean
  skipped?: boolean
}

function vars(ctx: RunCtx): Record<string, string> {
  const names = ctx.files.map((f) => basename(f))
  const shown =
    names.slice(0, 5).join(', ') + (names.length > 5 ? ` ほか ${names.length - 5} 件` : '')
  const q = (s: string): string =>
    process.platform === 'win32' ? `"${s.replace(/"/g, '')}"` : `'${s.replace(/'/g, `'\\''`)}'`
  return {
    ...dateVars(),
    count: String(ctx.files.length + ctx.removed.length),
    names: shown || ctx.removed.map((f) => basename(f)).join(', '),
    file: ctx.files[0] ?? '',
    name: names[0] ?? '',
    folder: ctx.folder?.path ?? '',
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
class SkipError extends Error {}

function resolveDir(t: string, ctx: RunCtx): string {
  const d = fillTemplate(t.trim(), vars(ctx))
  if (!d) return ''
  if (/^([a-zA-Z]:[\\/]|[\\/])/.test(d)) return d
  // 相対パスは監視フォルダ (無ければ最初のファイルのフォルダ) から
  const base = ctx.folder?.path ?? (ctx.files[0] ? dirname(ctx.files[0]) : homedir())
  return join(base, d)
}

function repoOf(step: { repo: string }, ctx: RunCtx): string {
  const given = resolveDir(step.repo, ctx)
  const from = given || ctx.files[0] || ctx.removed[0] || ctx.folder?.path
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
        FILEHUB_FOLDER: ctx.folder?.path ?? ''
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

async function execStep(s: Step, ctx: RunCtx): Promise<StepResult> {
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
    case 'wait':
      if (!dry) await sleep(Math.min(3600, Math.max(0, s.sec)) * 1000)
      return { message: `${s.sec} 秒待ちました` }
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
    case 'gitCommit': {
      const root = repoOf(s, ctx)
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
    }
    case 'gitPush': {
      const root = repoOf(s, ctx)
      if (dry) return { message: `${basename(root)} をプッシュします` }
      return { message: await gitPush(root) }
    }
    case 'gitPull': {
      const root = repoOf(s, ctx)
      if (dry) return { message: `${basename(root)} をプルします` }
      markSelf([root])
      return { message: await gitPull(root) }
    }
    case 'command': {
      const cmd = fillTemplate(s.command, vars(ctx)).trim()
      if (!cmd) throw new Error('コマンドを入力してください')
      const cwd =
        resolveDir(s.cwd, ctx) ||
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
      if (Notification.isSupported()) new Notification({ title, body }).show()
      return { message: `通知しました: ${title}` }
    }
  }
}

/* ---------------- 実行 ---------------- */

const recent = new Map<string, number[]>()
const RATE_LIMIT = 20

async function runWorkflow(w: Workflow, input: RunInput): Promise<WorkflowRun> {
  const run: WorkflowRun = {
    id: newId(),
    workflowId: w.id,
    name: w.name,
    cause: input.cause,
    dryRun: input.dry,
    startedAt: Date.now(),
    status: 'running',
    steps: [],
    files: [...input.files, ...input.removed].slice(0, 20)
  }
  // 回数の上限 (1 分に 20 回まで)
  if (!input.dry) {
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
    files: input.files,
    removed: input.removed,
    touched: new Set(),
    dry: input.dry,
    folder: folderOf('folderId' in t ? t.folderId : undefined),
    outDirs: []
  }
  run.steps.push({ label: 'きっかけ', status: 'ok', message: input.cause, ms: 0 })
  let status: WorkflowRun['status'] = 'ok'
  for (let i = 0; i < w.steps.length; i++) {
    const s = w.steps[i]
    ctx.outDirs = w.steps
      .slice(i + 1)
      .flatMap((x) => (x.type === 'pdf' && x.dest ? [resolveDir(x.dest, ctx)] : []))
    const t0 = Date.now()
    const label = STEP_INFO[s.type].label
    let log: RunStepLog
    try {
      const r = await execStep(s, ctx)
      log = { label, status: r.stop ? 'skipped' : 'ok', message: r.message, ms: Date.now() - t0 }
      run.steps.push(log)
      if (r.stop) {
        status = 'skipped'
        break
      }
    } catch (e) {
      const skip = e instanceof SkipError
      run.steps.push({
        label,
        status: skip ? 'skipped' : 'error',
        message: e instanceof Error ? e.message : String(e),
        ms: Date.now() - t0
      })
      status = skip ? 'skipped' : 'error'
      break
    }
    pushRuns()
  }
  run.status = status
  run.endedAt = Date.now()
  running.delete(w.id)
  pushRuns()
  saveRunsSoon()
  if (status === 'error' && !input.dry && Notification.isSupported())
    new Notification({
      title: `「${w.name}」が失敗しました`,
      body: run.steps.at(-1)?.message.slice(0, 200) ?? ''
    }).show()
  // 実行中に溜まった変化があれば続けて処理
  if (pending.get(w.id)?.files.size) schedule(w.id, 1000)
  return run
}

/* ---------------- 画面からの操作 ---------------- */

function cleanWorkflow(w: Workflow): Workflow {
  return {
    id: String(w.id || newId()),
    name: String(w.name || '名前のないワークフロー').slice(0, 100),
    enabled: !!w.enabled,
    version: 1,
    trigger: w.trigger,
    steps: Array.isArray(w.steps) ? w.steps.map((s) => ({ ...s, id: s.id || newId() })) : [],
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

export async function runNow(id: string, dry: boolean): Promise<WorkflowRun> {
  const w = data.workflows.find((x) => x.id === id)
  if (!w) throw new Error('ワークフローが見つかりません')
  const t = w.trigger
  if (t.type === 'file') {
    // ファイルの変化がきっかけのものは、フォルダの最近のファイルで試す
    const f = folderOf(t.folderId)
    if (!f) throw new Error('監視フォルダを選んでください')
    const files = await recentMatching(t, f.path, dry ? 20 : 20)
    return runWorkflow(w, {
      files,
      removed: [],
      cause: `${dry ? '試しに実行' : '手動で実行'}（最近のファイル ${files.length} 件）`,
      dry
    })
  }
  return runFromFolder(w, dry ? '試しに実行' : '手動で実行', dry)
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

export function exportWorkflow(id: string): WorkflowExport {
  const w = data.workflows.find((x) => x.id === id)
  if (!w) throw new Error('ワークフローが見つかりません')
  const { name, version, trigger, steps } = w
  const t = trigger
  return {
    format: 'filehub-flow',
    version: 1,
    workflow: { name, version, trigger, steps },
    folderPath: 'folderId' in t ? folderOf(t.folderId)?.path : undefined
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
  const w = cleanWorkflow({
    ...x.workflow,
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
  // アプリ起動時のきっかけ
  setTimeout(() => {
    for (const w of data.workflows)
      if (w.enabled && w.trigger.type === 'appStart') void runFromFolder(w, 'アプリ起動時')
    // 閉じていた間の変化 (フォルダの設定でオンのとき)
    if (since)
      for (const w of data.workflows) {
        const t = w.trigger
        if (!w.enabled || t.type !== 'file' || !t.events.some((e) => e !== 'remove')) continue
        const f = folderOf(t.folderId)
        if (!f?.catchUp || f.paused) continue
        void recentMatching(t, f.path, 200, since).then((files) => {
          if (files.length)
            void runWorkflow(w, {
              files,
              removed: [],
              cause: `閉じていた間に変わった ${files.length} 件`,
              dry: false
            })
        })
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
  await saveData().catch(() => {})
  await fs.writeFile(runsFile(), JSON.stringify(runs.slice(0, MAX_RUNS)), 'utf8').catch(() => {})
}
