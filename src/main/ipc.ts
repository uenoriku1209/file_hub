import { app, dialog, ipcMain, shell, BrowserWindow, nativeImage } from 'electron'
import { promises as fs } from 'fs'
import { join, normalize, sep } from 'path'
import { listDir, scanDir, readBytes, createFolder } from './fileOps'
import {
  gitStatus,
  gitBranches,
  gitSwitch,
  gitCommit,
  gitStage,
  gitPush,
  gitPull,
  gitAddRemote,
  gitRemoveRemote,
  gitSetIdentity,
  gitGraph,
  gitBranchAt,
  gitViewAt,
  gitDeleteBranch,
  gitRestore,
  gitSetup
} from './git'
import { loadCommands, saveCommands } from './commands'
import type { GitRestoreMode, GitSetupOptions, SavedCommand } from '../shared/git'
import { previewDocx, previewXlsx, previewPptx } from './previews'
import { createFile } from './creators'
import { openInVSCode } from './vscode'
import {
  savePngCopy,
  compressPaths,
  extractArchive,
  listArchive,
  movePaths,
  copyPaths,
  movePairs,
  renamePath,
  trashPaths
} from './fileManage'
import { convertToPdf, htmlToPdf, detectEngines, warmUpPdf, pdfForPreview } from './pdfConvert'
import {
  availableShells,
  createSession,
  writeSession,
  resizeSession,
  killSession
} from './terminal'
import { applyOrganize } from './organize'
import { readClipboardFiles, writeClipboardFiles } from './clipboardFiles'
import { watchDir, unwatchDir } from './watch'
import { inspectKeyFile } from './keyInfo'
import { listPlaces } from './places'
import {
  cancelRun,
  decideGate,
  deleteRecipe,
  deleteWorkflow,
  exportRecipe,
  exportWorkflow,
  getState as getWorkflowState,
  importRecipe,
  importWorkflow,
  listRuns,
  rerunFrom,
  runNow,
  saveFolders,
  saveRecipe,
  saveWorkflow,
  setEnabled
} from './workflows'
import type {
  GateDecision,
  ReviewItem,
  Recipe,
  RecipeExport,
  RunOptions,
  WatchFolder,
  Workflow,
  WorkflowExport
} from '../shared/workflow'
import {
  aiOrganize,
  aiSearch,
  aiSearchAll,
  aiSummarize,
  buildIndex,
  cancelAiJob,
  indexStatus,
  listAiModels,
  loadAiSettings,
  saveAiSettings
} from './ai'
import type { AiOrganizeOptions, AiProgress, AiSettings } from '../shared/ai'
import icon from '../../resources/icon.png?asset'
import {
  cancelJob,
  createProject,
  detectEnv,
  installUv,
  packageAction,
  projectInfo
} from './devenv'
import type { CreateOptions, OrganizePlan, Result } from '../shared/types'
import type { DevLog, PackageAction, ProjectOptions, UvInstallMethod } from '../shared/devenv'
import type { PdfHtmlOptions, PdfKind, PdfOptions } from '../shared/pdf'

/** 例外を { ok, error } 形式に包んでレンダラーへ返す */
function handle<A extends unknown[], T>(
  channel: string,
  fn: (e: Electron.IpcMainInvokeEvent, ...args: A) => Promise<T> | T
): void {
  ipcMain.handle(channel, async (e, ...args): Promise<Result<T>> => {
    try {
      return { ok: true, value: await fn(e, ...(args as A)) }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })
}

/** pdf.js 用のフォント・CMap などの置き場所 */
function pdfAssetRoot(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'app.asar.unpacked', 'resources', 'pdfjs')
    : join(app.getAppPath(), 'resources', 'pdfjs')
}

export function registerIpc(): void {
  handle('dialog:selectFolder', async (e, title?: string) => {
    const win = BrowserWindow.fromWebContents(e.sender)!
    const r = await dialog.showOpenDialog(win, {
      title: title ?? '表示するフォルダを選択',
      properties: ['openDirectory', 'createDirectory']
    })
    return r.canceled ? null : r.filePaths[0]
  })

  handle('dialog:selectFile', async (e, title?: string) => {
    const win = BrowserWindow.fromWebContents(e.sender)!
    const r = await dialog.showOpenDialog(win, {
      title: title ?? 'ファイルを選ぶ',
      properties: ['openFile']
    })
    return r.canceled ? null : r.filePaths[0]
  })

  handle('dialog:pickImages', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)!
    const r = await dialog.showOpenDialog(win, {
      title: '挿入する画像を選択',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: '画像', extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp'] }]
    })
    return r.canceled ? [] : r.filePaths
  })

  handle('fs:list', (_e, dir: string) => listDir(dir))
  handle('fs:organize', (_e, plan: OrganizePlan) => applyOrganize(plan))
  handle('fs:savePngCopy', (_e, src: string, png: Uint8Array) => savePngCopy(src, png))
  handle('fs:scan', (_e, dir: string) => scanDir(dir))
  handle('fs:readBytes', (_e, p: string, limit?: number) => readBytes(p, limit))
  handle('fs:exists', async (_e, p: string) => {
    try {
      await fs.access(p)
      return true
    } catch {
      return false
    }
  })

  handle('preview:docx', (_e, p: string) => previewDocx(p))
  handle('preview:xlsx', (_e, p: string) => previewXlsx(p))
  handle('preview:pptx', (_e, p: string) => previewPptx(p))

  handle('pdf:asset', async (_e, kind: string, filename: string) => {
    if (!['cmaps', 'standard_fonts', 'wasm'].includes(kind)) throw new Error('invalid kind')
    const base = join(pdfAssetRoot(), kind)
    const full = normalize(join(base, filename))
    if (!full.startsWith(base + sep)) throw new Error('invalid path')
    return fs.readFile(full)
  })

  handle('shell:openPath', async (_e, p: string) => {
    const err = await shell.openPath(p)
    if (err) throw new Error(err)
  })
  handle('shell:reveal', (_e, p: string) => shell.showItemInFolder(p))
  handle('vscode:open', (_e, p: string, folder?: string) => openInVSCode(p, folder))

  handle('file:create', (_e, o: CreateOptions) => createFile(o))

  handle('pdf:engines', () => detectEngines())
  handle('pdf:warmup', (_e, kinds: PdfKind[]) => warmUpPdf(kinds))
  handle('pdf:forPreview', (_e, p: string) => pdfForPreview(p))
  handle('pdf:convert', (_e, p: string, o: PdfOptions) => convertToPdf(p, o))
  handle('pdf:fromHtml', (_e, html: string, o: PdfHtmlOptions) => htmlToPdf(html, o))

  handle('fs:mkdir', (_e, parent: string, name: string) => createFolder(parent, name))
  handle('fs:trash', (_e, paths: string[]) => trashPaths(paths))
  handle('fs:rename', (_e, p: string, name: string) => renamePath(p, name))
  handle('fs:move', (_e, paths: string[], dest: string) => movePaths(paths, dest))
  handle('fs:extract', (_e, p: string) => extractArchive(p))
  handle('fs:compress', (_e, paths: string[]) => compressPaths(paths))
  handle('fs:listArchive', (_e, p: string) => listArchive(p))
  handle('fs:copy', (_e, paths: string[], dest: string) => copyPaths(paths, dest))
  handle('fs:movePairs', (_e, pairs: { from: string; to: string }[]) => movePairs(pairs))
  handle('fs:keyInfo', (_e, p: string) => inspectKeyFile(p))
  handle('clip:readFiles', () => readClipboardFiles())
  handle('clip:writeFiles', (_e, paths: string[], cut: boolean) => writeClipboardFiles(paths, cut))
  ipcMain.on('fs:watch', (e, id: string, dir: string, recursive: boolean) =>
    watchDir(e.sender, id, dir, recursive)
  )
  ipcMain.on('fs:unwatch', (e, id: string) => unwatchDir(e.sender, id))

  /* ---------- アプリの外へドラッグ ---------- */
  let dragIcon: Electron.NativeImage | null = null
  ipcMain.on('drag:start', (e, paths: string[]) => {
    if (!paths.length) return
    dragIcon ??= nativeImage.createFromPath(icon).resize({ width: 32, height: 32 })
    e.sender.startDrag({ file: paths[0], files: paths, icon: dragIcon })
  })

  /* ---------- ローカル AI ---------- */
  const aiSend =
    (sender: Electron.WebContents) =>
    (p: AiProgress): void => {
      if (!sender.isDestroyed()) sender.send('ai:progress', p)
    }
  handle('ai:loadSettings', () => loadAiSettings())
  handle('ai:saveSettings', (_e, s: AiSettings) => saveAiSettings(s))
  handle('ai:models', (_e, s: AiSettings) => listAiModels(s))
  handle('ai:status', (_e, root: string) => indexStatus(root))
  handle('ai:index', (e, root: string, job: string) => buildIndex(root, job, aiSend(e.sender)))
  handle('ai:search', (_e, root: string, q: string) => aiSearch(root, q))
  handle('ai:searchAll', (_e, q: string) => aiSearchAll(q))
  handle('places:list', () => listPlaces())
  handle('ai:summarize', (e, paths: string[], job: string) =>
    aiSummarize(paths, job, aiSend(e.sender))
  )
  handle('ai:organize', (e, dir: string, job: string, opts?: AiOrganizeOptions) =>
    aiOrganize(dir, job, aiSend(e.sender), opts)
  )
  ipcMain.on('ai:cancel', (_e, job: string) => cancelAiJob(job))

  /* ---------- ワークフロー ---------- */
  const saveJson = async (
    e: Electron.IpcMainInvokeEvent,
    title: string,
    name: string,
    ext: string,
    body: unknown
  ): Promise<string | null> => {
    const win = BrowserWindow.fromWebContents(e.sender)!
    const r = await dialog.showSaveDialog(win, {
      title,
      defaultPath: `${name.replace(/[\\/:*?"<>|]/g, '_')}.${ext}.json`,
      filters: [{ name: 'File Hub', extensions: ['json'] }]
    })
    if (r.canceled || !r.filePath) return null
    await fs.writeFile(r.filePath, JSON.stringify(body, null, 2), 'utf8')
    return r.filePath
  }
  const openJson = async (e: Electron.IpcMainInvokeEvent, title: string): Promise<unknown> => {
    const win = BrowserWindow.fromWebContents(e.sender)!
    const r = await dialog.showOpenDialog(win, {
      title,
      properties: ['openFile'],
      filters: [{ name: 'File Hub', extensions: ['json'] }]
    })
    if (r.canceled || !r.filePaths[0]) return null
    return JSON.parse(await fs.readFile(r.filePaths[0], 'utf8'))
  }
  handle('wf:state', () => getWorkflowState())
  handle('wf:runs', (_e, id?: string) => listRuns(id))
  handle('wf:save', (_e, w: Workflow) => saveWorkflow(w))
  handle('wf:delete', (_e, id: string) => deleteWorkflow(id))
  handle('wf:enable', (_e, id: string, on: boolean) => setEnabled(id, on))
  handle('wf:folders', (_e, list: WatchFolder[]) => saveFolders(list))
  handle('wf:run', (_e, id: string, o?: RunOptions) => runNow(id, o ?? {}))
  handle('wf:rerun', (_e, runId: string, index: number, stepMode?: boolean) =>
    rerunFrom(runId, index, !!stepMode)
  )
  handle('wf:decide', (_e, runId: string, gateId: string, d: GateDecision, edits?: ReviewItem[]) =>
    decideGate(runId, gateId, d, edits)
  )
  handle('wf:cancel', (_e, runId: string) => cancelRun(runId))
  handle('wf:export', (e, id: string) => {
    const x = exportWorkflow(id)
    return saveJson(e, 'ワークフローを書き出す', x.workflow.name, 'flow', x)
  })
  handle('wf:import', async (e) => {
    const x = await openJson(e, 'ワークフローを読み込む')
    return x ? importWorkflow(x as WorkflowExport) : null
  })
  handle('wf:saveRecipe', (_e, r: Recipe) => saveRecipe(r))
  handle('wf:deleteRecipe', (_e, id: string) => deleteRecipe(id))
  handle('wf:exportRecipe', (e, id: string) => {
    const x = exportRecipe(id)
    return saveJson(e, 'レシピを書き出す', x.recipe.name, 'recipe', x)
  })
  handle('wf:importRecipe', async (e) => {
    const x = await openJson(e, 'レシピを読み込む')
    return x ? importRecipe(x as RecipeExport) : null
  })

  /* ---------- コマンド一覧 ---------- */
  handle('commands:load', () => loadCommands())
  handle('commands:save', (_e, list: SavedCommand[]) => saveCommands(list))

  /* ---------- Git ---------- */
  handle('git:status', (_e, dir: string) => gitStatus(dir))
  handle('git:branches', (_e, dir: string) => gitBranches(dir))
  handle('git:switch', (_e, dir: string, name: string, create: boolean) =>
    gitSwitch(dir, name, create)
  )
  handle('git:stage', (_e, dir: string, files: string[]) => gitStage(dir, files))
  handle('git:commit', (_e, dir: string, message: string, files: string[] | 'all' | 'staged') =>
    gitCommit(dir, message, files)
  )
  handle('git:push', (_e, dir: string) => gitPush(dir))
  handle('git:pull', (_e, dir: string) => gitPull(dir))
  handle('git:addRemote', (_e, dir: string, url: string, name?: string) =>
    gitAddRemote(dir, url, name || 'origin')
  )
  handle('git:removeRemote', (_e, dir: string, name: string) => gitRemoveRemote(dir, name))
  handle('git:graph', (_e, dir: string, limit?: number) => gitGraph(dir, limit))
  handle('git:branchAt', (_e, dir: string, name: string, hash: string) =>
    gitBranchAt(dir, name, hash)
  )
  handle('git:viewAt', (_e, dir: string, hash: string) => gitViewAt(dir, hash))
  handle('git:deleteBranch', (_e, dir: string, name: string) => gitDeleteBranch(dir, name))
  handle('git:restore', (_e, dir: string, hash: string, mode: GitRestoreMode) =>
    gitRestore(dir, hash, mode)
  )
  handle('git:identity', (_e, dir: string, name: string, email: string) =>
    gitSetIdentity(dir, name, email)
  )
  handle('git:setup', (e, dir: string, o: GitSetupOptions) =>
    gitSetup(dir, o, (log) => {
      if (!e.sender.isDestroyed()) e.sender.send('git:setupStep', log)
    })
  )

  /* ---------- 開発環境 (プロジェクト作成・パッケージ) ---------- */
  const logTo =
    (sender: Electron.WebContents, job: string) =>
    (kind: DevLog['kind'], text: string): void => {
      if (!sender.isDestroyed()) sender.send('devenv:log', { job, kind, text } satisfies DevLog)
    }
  handle('devenv:detect', () => detectEnv())
  handle('devenv:installUv', (e, method: UvInstallMethod, job: string) =>
    installUv(method, job, logTo(e.sender, job))
  )
  handle('devenv:create', (e, o: ProjectOptions, job: string) =>
    createProject(o, job, logTo(e.sender, job))
  )
  handle('devenv:info', (_e, dir: string) => projectInfo(dir))
  handle('devenv:package', (e, dir: string, action: PackageAction, job: string) =>
    packageAction(dir, action, job, logTo(e.sender, job))
  )
  ipcMain.on('devenv:cancel', (_e, job: string) => cancelJob(job))

  handle('pty:shells', () => availableShells())
  handle('pty:create', (e, opts: { shellId?: string; cwd?: string; cols: number; rows: number }) =>
    createSession(e.sender, opts)
  )
  ipcMain.on('pty:write', (_e, id: number, data: string) => writeSession(id, data))
  ipcMain.on('pty:resize', (_e, id: number, cols: number, rows: number) =>
    resizeSession(id, cols, rows)
  )
  ipcMain.on('pty:kill', (_e, id: number) => killSession(id))
}
