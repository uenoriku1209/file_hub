import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type {
  AiIndexStatus,
  AiOrganizeGroup,
  AiOrganizeOptions,
  AiProgress,
  AiSearchHit,
  AiSettings
} from '../shared/ai'
import type { Api } from '../shared/api'
import type {
  GitBranches,
  GitGraph,
  GitRestoreMode,
  GitSetupOptions,
  GitStatus,
  GitStepLog,
  SavedCommand
} from '../shared/git'
import type {
  DevEnv,
  DevLog,
  PackageAction,
  ProjectInfo,
  ProjectOptions,
  UvInstallMethod
} from '../shared/devenv'
import type {
  GateDecision,
  ReviewItem,
  Recipe,
  RunOptions,
  WatchFolder,
  Workflow,
  WorkflowRun,
  WorkflowState
} from '../shared/workflow'
import type { PdfEngines, PdfHtmlOptions, PdfKind, PdfOptions, PdfResult } from '../shared/pdf'
import type {
  ArchiveListing,
  ClipboardFiles,
  KeyFileInfo,
  CreateOptions,
  DocxPreview,
  FsEntry,
  OrganizePlan,
  OrganizeResult,
  Place,
  Result,
  ScanResult,
  SheetPreview,
  ShellInfo,
  SlidePreview
} from '../shared/types'

/** Result 形式を解いて、失敗時は例外にする */
async function call<T>(channel: string, ...args: unknown[]): Promise<T> {
  const r = (await ipcRenderer.invoke(channel, ...args)) as Result<T>
  if (!r.ok) throw new Error(r.error ?? '不明なエラー')
  return r.value as T
}

const api: Api = {
  platform: process.platform,

  selectFolder: (title?: string) => call<string | null>('dialog:selectFolder', title),
  pickImages: () => call<string[]>('dialog:pickImages'),
  selectFile: (title?: string) => call<string | null>('dialog:selectFile', title),

  listDir: (dir: string) => call<FsEntry[]>('fs:list', dir),
  organize: (plan: OrganizePlan) => call<OrganizeResult>('fs:organize', plan),
  savePngCopy: (src: string, png: Uint8Array) => call<string>('fs:savePngCopy', src, png),
  scanDir: (dir: string) => call<ScanResult>('fs:scan', dir),
  places: () => call<Place[]>('places:list'),
  readBytes: (p: string, limit?: number) => call<Uint8Array>('fs:readBytes', p, limit),
  exists: (p: string) => call<boolean>('fs:exists', p),

  previewDocx: (p: string) => call<DocxPreview>('preview:docx', p),
  previewXlsx: (p: string) => call<SheetPreview[]>('preview:xlsx', p),
  previewPptx: (p: string) => call<SlidePreview[]>('preview:pptx', p),
  pdfAsset: (kind: string, filename: string) => call<Uint8Array>('pdf:asset', kind, filename),

  openPath: (p: string) => call<void>('shell:openPath', p),
  revealInFolder: (p: string) => call<void>('shell:reveal', p),
  openInVSCode: (p: string, folder?: string) => call<void>('vscode:open', p, folder),

  createFile: (o: CreateOptions) => call<string>('file:create', o),
  createFolder: (parent: string, name: string) => call<string>('fs:mkdir', parent, name),
  trash: (paths: string[]) => call<void>('fs:trash', paths),
  rename: (p: string, newName: string) => call<string>('fs:rename', p, newName),
  move: (paths: string[], dest: string) => call<string[]>('fs:move', paths, dest),
  extract: (p: string) => call<string>('fs:extract', p),
  compress: (paths: string[]) => call<string>('fs:compress', paths),
  listArchive: (p: string) => call<ArchiveListing>('fs:listArchive', p),
  copy: (paths: string[], dest: string) => call<string[]>('fs:copy', paths, dest),
  movePairs: (pairs: { from: string; to: string }[]) => call<string[]>('fs:movePairs', pairs),
  keyInfo: (p: string) => call<KeyFileInfo>('fs:keyInfo', p),
  readClipboardFiles: () => call<ClipboardFiles>('clip:readFiles'),
  writeClipboardFiles: (paths: string[], cut: boolean) => call<void>('clip:writeFiles', paths, cut),
  watchDir: (id: string, dir: string, recursive: boolean) =>
    ipcRenderer.send('fs:watch', id, dir, recursive),
  unwatchDir: (id: string) => ipcRenderer.send('fs:unwatch', id),
  onDirChanged: (cb: (id: string) => void) => {
    const l = (_: unknown, id: string): void => cb(id)
    ipcRenderer.on('fs:changed', l)
    return () => ipcRenderer.removeListener('fs:changed', l)
  },
  startDrag: (paths: string[]) => ipcRenderer.send('drag:start', paths),
  pathForFile: (file: File) => webUtils.getPathForFile(file),
  ai: {
    loadSettings: () => call<AiSettings>('ai:loadSettings'),
    saveSettings: (s: AiSettings) => call<AiSettings>('ai:saveSettings', s),
    models: (s: AiSettings) => call<string[]>('ai:models', s),
    status: (root: string) => call<AiIndexStatus>('ai:status', root),
    index: (root: string, job: string) => call<AiIndexStatus>('ai:index', root, job),
    search: (root: string, q: string) => call<AiSearchHit[]>('ai:search', root, q),
    searchAll: (q: string) => call<AiSearchHit[]>('ai:searchAll', q),
    summarize: (paths: string[], job: string) => call<string>('ai:summarize', paths, job),
    organize: (dir: string, job: string, opts?: AiOrganizeOptions) =>
      call<AiOrganizeGroup[]>('ai:organize', dir, job, opts),
    cancel: (job: string) => ipcRenderer.send('ai:cancel', job),
    onProgress: (cb: (p: AiProgress) => void) => {
      const l = (_: unknown, p: AiProgress): void => cb(p)
      ipcRenderer.on('ai:progress', l)
      return () => ipcRenderer.removeListener('ai:progress', l)
    }
  },
  loadCommands: () => call<SavedCommand[]>('commands:load'),
  saveCommands: (list: SavedCommand[]) => call<SavedCommand[]>('commands:save', list),
  git: {
    status: (dir: string) => call<GitStatus>('git:status', dir),
    branches: (dir: string) => call<GitBranches>('git:branches', dir),
    switchBranch: (dir: string, name: string, create: boolean) =>
      call<string>('git:switch', dir, name, create),
    stage: (dir: string, files: string[]) => call<string>('git:stage', dir, files),
    commit: (dir: string, message: string, files: string[] | 'all' | 'staged') =>
      call<string>('git:commit', dir, message, files),
    push: (dir: string) => call<string>('git:push', dir),
    pull: (dir: string) => call<string>('git:pull', dir),
    addRemote: (dir: string, url: string, name?: string) =>
      call<void>('git:addRemote', dir, url, name),
    removeRemote: (dir: string, name: string) => call<void>('git:removeRemote', dir, name),
    setIdentity: (dir: string, name: string, email: string) =>
      call<void>('git:identity', dir, name, email),
    setup: (dir: string, o: GitSetupOptions) => call<void>('git:setup', dir, o),
    graph: (dir: string, limit?: number) => call<GitGraph>('git:graph', dir, limit),
    branchAt: (dir: string, name: string, hash: string) =>
      call<string>('git:branchAt', dir, name, hash),
    viewAt: (dir: string, hash: string) => call<string>('git:viewAt', dir, hash),
    deleteBranch: (dir: string, name: string) => call<string>('git:deleteBranch', dir, name),
    restore: (dir: string, hash: string, mode: GitRestoreMode) =>
      call<string>('git:restore', dir, hash, mode),
    onSetupStep: (cb: (log: GitStepLog) => void) => {
      const l = (_: unknown, log: GitStepLog): void => cb(log)
      ipcRenderer.on('git:setupStep', l)
      return () => ipcRenderer.removeListener('git:setupStep', l)
    }
  },

  pdfEngines: () => call<PdfEngines>('pdf:engines'),
  warmUpPdf: (kinds: PdfKind[]) => call<void>('pdf:warmup', kinds),
  pdfForPreview: (p: string) => call<string>('pdf:forPreview', p),
  convertToPdf: (p: string, o: PdfOptions) => call<PdfResult>('pdf:convert', p, o),
  htmlToPdf: (html: string, o: PdfHtmlOptions) => call<PdfResult>('pdf:fromHtml', html, o),

  setTheme: (mode: 'light' | 'dark') => ipcRenderer.send('theme:set', mode),
  setTitleBarColors: (bg: string, fg: string) => ipcRenderer.send('window:titleBar', bg, fg),
  setNoticePalette: (p: Record<string, string | boolean>) => ipcRenderer.send('notice:palette', p),

  devenv: {
    detect: () => call<DevEnv>('devenv:detect'),
    installUv: (method: UvInstallMethod, job: string) =>
      call<string>('devenv:installUv', method, job),
    create: (o: ProjectOptions, job: string) => call<string>('devenv:create', o, job),
    info: (dir: string) => call<ProjectInfo | null>('devenv:info', dir),
    packageAction: (dir: string, action: PackageAction, job: string) =>
      call<ProjectInfo | null>('devenv:package', dir, action, job),
    cancel: (job: string) => ipcRenderer.send('devenv:cancel', job),
    onLog: (cb: (log: DevLog) => void) => {
      const l = (_: unknown, log: DevLog): void => cb(log)
      ipcRenderer.on('devenv:log', l)
      return () => ipcRenderer.removeListener('devenv:log', l)
    }
  },

  terminal: {
    shells: () => call<ShellInfo[]>('pty:shells'),
    create: (opts: { shellId?: string; cwd?: string; cols: number; rows: number }) =>
      call<{ id: number; label: string }>('pty:create', opts),
    write: (id: number, data: string) => ipcRenderer.send('pty:write', id, data),
    resize: (id: number, cols: number, rows: number) =>
      ipcRenderer.send('pty:resize', id, cols, rows),
    kill: (id: number) => ipcRenderer.send('pty:kill', id),
    onData: (cb: (id: number, data: string) => void) => {
      const l = (_: unknown, id: number, data: string): void => cb(id, data)
      ipcRenderer.on('pty:data', l)
      return () => ipcRenderer.removeListener('pty:data', l)
    },
    onExit: (cb: (id: number, code: number) => void) => {
      const l = (_: unknown, id: number, code: number): void => cb(id, code)
      ipcRenderer.on('pty:exit', l)
      return () => ipcRenderer.removeListener('pty:exit', l)
    }
  },

  workflows: {
    state: () => call<WorkflowState>('wf:state'),
    runs: (id?: string) => call<WorkflowRun[]>('wf:runs', id),
    save: (w: Workflow) => call<WorkflowState>('wf:save', w),
    remove: (id: string) => call<WorkflowState>('wf:delete', id),
    setEnabled: (id: string, on: boolean) => call<WorkflowState>('wf:enable', id, on),
    saveFolders: (list: WatchFolder[]) => call<WorkflowState>('wf:folders', list),
    run: (id: string, o?: RunOptions) => call<WorkflowRun>('wf:run', id, o),
    rerun: (runId: string, index: number, stepMode?: boolean) =>
      call<WorkflowRun>('wf:rerun', runId, index, stepMode),
    decide: (runId: string, gateId: string, d: GateDecision, edits?: ReviewItem[]) =>
      call<void>('wf:decide', runId, gateId, d, edits),
    cancel: (runId: string) => call<void>('wf:cancel', runId),
    exportFile: (id: string) => call<string | null>('wf:export', id),
    importFile: () => call<Workflow | null>('wf:import'),
    saveRecipe: (r: Recipe) => call<WorkflowState>('wf:saveRecipe', r),
    removeRecipe: (id: string) => call<WorkflowState>('wf:deleteRecipe', id),
    exportRecipe: (id: string) => call<string | null>('wf:exportRecipe', id),
    importRecipe: () => call<Recipe | null>('wf:importRecipe'),
    onState: (cb: (s: WorkflowState) => void) => {
      const l = (_: unknown, s: WorkflowState): void => cb(s)
      ipcRenderer.on('wf:state', l)
      return () => ipcRenderer.removeListener('wf:state', l)
    },
    onRuns: (cb: (r: WorkflowRun[]) => void) => {
      const l = (_: unknown, r: WorkflowRun[]): void => cb(r)
      ipcRenderer.on('wf:runs', l)
      return () => ipcRenderer.removeListener('wf:runs', l)
    },
    onOpen: (cb: (runId: string) => void) => {
      const l = (_: unknown, id: string): void => cb(id)
      ipcRenderer.on('wf:open', l)
      return () => ipcRenderer.removeListener('wf:open', l)
    }
  }
}

contextBridge.exposeInMainWorld('api', api)
