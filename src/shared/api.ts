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
  ScanResult,
  SheetPreview,
  ShellInfo,
  SlidePreview
} from './types'
import type {
  GitBranches,
  GitGraph,
  GitRestoreMode,
  GitSetupOptions,
  GitStatus,
  GitStepLog,
  SavedCommand
} from './git'
import type {
  DevEnv,
  DevLog,
  PackageAction,
  ProjectInfo,
  ProjectOptions,
  UvInstallMethod
} from './devenv'
import type {
  AiIndexStatus,
  AiOrganizeGroup,
  AiOrganizeOptions,
  AiProgress,
  AiSearchHit,
  AiSettings
} from './ai'
import type {
  GateDecision,
  ReviewItem,
  Recipe,
  RunOptions,
  WatchFolder,
  Workflow,
  WorkflowRun,
  WorkflowState
} from './workflow'
import type { PdfEngines, PdfHtmlOptions, PdfKind, PdfOptions, PdfResult } from './pdf'

/** プリロードからレンダラーに公開する API */
export interface Api {
  platform: string
  selectFolder(title?: string): Promise<string | null>
  pickImages(): Promise<string[]>
  /** ファイルを 1 つ選ぶ */
  selectFile(title?: string): Promise<string | null>
  listDir(dir: string): Promise<FsEntry[]>
  /** 一括整理の計画を実行する */
  organize(plan: OrganizePlan): Promise<OrganizeResult>
  /** 画像の PNG 版を元のファイルの隣に保存して、そのパスを返す */
  savePngCopy(src: string, png: Uint8Array): Promise<string>
  scanDir(dir: string): Promise<ScanResult>
  /** よく使うフォルダとドライブ */
  places(): Promise<Place[]>
  readBytes(p: string, limit?: number): Promise<Uint8Array>
  exists(p: string): Promise<boolean>
  previewDocx(p: string): Promise<DocxPreview>
  previewXlsx(p: string): Promise<SheetPreview[]>
  previewPptx(p: string): Promise<SlidePreview[]>
  pdfAsset(kind: string, filename: string): Promise<Uint8Array>
  openPath(p: string): Promise<void>
  revealInFolder(p: string): Promise<void>
  openInVSCode(p: string, folder?: string): Promise<void>
  createFile(o: CreateOptions): Promise<string>
  createFolder(parent: string, name: string): Promise<string>
  /** ごみ箱に移す */
  trash(paths: string[]): Promise<void>
  /** 名前を変更して、新しいパスを返す */
  rename(p: string, newName: string): Promise<string>
  /** dest フォルダへ移動して、移動後のパスを返す */
  move(paths: string[], dest: string): Promise<string[]>
  /** 圧縮ファイルを展開して、展開先のフォルダを返す */
  extract(p: string): Promise<string>
  /** zip に圧縮して、作った zip のパスを返す */
  compress(paths: string[]): Promise<string>
  listArchive(p: string): Promise<ArchiveListing>
  /** dest フォルダへコピーして、コピー先のパスを返す */
  copy(paths: string[], dest: string): Promise<string[]>
  /** 1 つずつ指定した場所へ移動する (元に戻す用) */
  movePairs(pairs: { from: string; to: string }[]): Promise<string[]>
  /** 鍵・証明書・署名ファイルの中身 */
  keyInfo(p: string): Promise<KeyFileInfo>
  /** OS のクリップボードのファイル */
  readClipboardFiles(): Promise<ClipboardFiles>
  writeClipboardFiles(paths: string[], cut: boolean): Promise<void>
  /** フォルダの変更を監視する (変わると onDirChanged に id が届く) */
  watchDir(id: string, dir: string, recursive: boolean): void
  unwatchDir(id: string): void
  onDirChanged(cb: (id: string) => void): () => void
  /** アプリの外へファイルをドラッグする */
  startDrag(paths: string[]): void
  /** ドロップされたファイルのパス */
  pathForFile(file: File): string
  ai: {
    loadSettings(): Promise<AiSettings>
    saveSettings(s: AiSettings): Promise<AiSettings>
    models(s: AiSettings): Promise<string[]>
    status(root: string): Promise<AiIndexStatus>
    index(root: string, job: string): Promise<AiIndexStatus>
    search(root: string, query: string): Promise<AiSearchHit[]>
    /** 作ってあるすべての索引から探す */
    searchAll(query: string): Promise<AiSearchHit[]>
    summarize(paths: string[], job: string): Promise<string>
    organize(dir: string, job: string, opts?: AiOrganizeOptions): Promise<AiOrganizeGroup[]>
    cancel(job: string): void
    onProgress(cb: (p: AiProgress) => void): () => void
  }
  loadCommands(): Promise<SavedCommand[]>
  saveCommands(list: SavedCommand[]): Promise<SavedCommand[]>
  git: {
    status(dir: string): Promise<GitStatus>
    branches(dir: string): Promise<GitBranches>
    switchBranch(dir: string, name: string, create: boolean): Promise<string>
    /** 選んだファイルだけを add された状態にする */
    stage(dir: string, files: string[]): Promise<string>
    commit(dir: string, message: string, files: string[] | 'all' | 'staged'): Promise<string>
    push(dir: string): Promise<string>
    pull(dir: string): Promise<string>
    /** 登録 (同じ名前があれば URL を変更) */
    addRemote(dir: string, url: string, name?: string): Promise<void>
    removeRemote(dir: string, name: string): Promise<void>
    setIdentity(dir: string, name: string, email: string): Promise<void>
    setup(dir: string, o: GitSetupOptions): Promise<void>
    /** すべてのブランチの履歴 (樹形図用) */
    graph(dir: string, limit?: number): Promise<GitGraph>
    /** そのコミットから新しいブランチを作って切り替える */
    branchAt(dir: string, name: string, hash: string): Promise<string>
    /** その時点の中身を見る (ブランチから外れる) */
    viewAt(dir: string, hash: string): Promise<string>
    deleteBranch(dir: string, name: string): Promise<string>
    /** 前の状態に戻す */
    restore(dir: string, hash: string, mode: GitRestoreMode): Promise<string>
    onSetupStep(cb: (log: GitStepLog) => void): () => void
  }
  pdfEngines(): Promise<PdfEngines>
  /** 変換に使う Office を先に起動しておく */
  warmUpPdf(kinds: PdfKind[]): Promise<void>
  /** Office 文書を PDF にしたもの (正確な見た目のプレビュー用。作ったものは使い回す) */
  pdfForPreview(p: string): Promise<string>
  convertToPdf(p: string, o: PdfOptions): Promise<PdfResult>
  htmlToPdf(html: string, o: PdfHtmlOptions): Promise<PdfResult>
  setTheme(mode: 'light' | 'dark'): void
  /** タイトルバーの色 (最小化・最大化・閉じるボタンの背景と記号) */
  setTitleBarColors(bg: string, fg: string): void
  /** 通知 (右下に出る小さなウィンドウ) の色 */
  setNoticePalette(p: Record<string, string | boolean>): void
  devenv: {
    /** このパソコンで使える Node・パッケージマネージャー・uv・Python */
    detect(): Promise<DevEnv>
    /** uv をインストールして、そのバージョンを返す */
    installUv(method: UvInstallMethod, job: string): Promise<string>
    /** プロジェクトを作って、そのフォルダを返す */
    create(o: ProjectOptions, job: string): Promise<string>
    /** uv / Node のプロジェクトなら、その情報 (それ以外は null) */
    info(dir: string): Promise<ProjectInfo | null>
    packageAction(dir: string, action: PackageAction, job: string): Promise<ProjectInfo | null>
    cancel(job: string): void
    onLog(cb: (log: DevLog) => void): () => void
  }
  terminal: {
    shells(): Promise<ShellInfo[]>
    create(opts: {
      shellId?: string
      cwd?: string
      cols: number
      rows: number
    }): Promise<{ id: number; label: string }>
    write(id: number, data: string): void
    resize(id: number, cols: number, rows: number): void
    kill(id: number): void
    onData(cb: (id: number, data: string) => void): () => void
    onExit(cb: (id: number, code: number) => void): () => void
  }
  workflows: {
    state(): Promise<WorkflowState>
    runs(workflowId?: string): Promise<WorkflowRun[]>
    save(w: Workflow): Promise<WorkflowState>
    remove(id: string): Promise<WorkflowState>
    setEnabled(id: string, on: boolean): Promise<WorkflowState>
    saveFolders(list: WatchFolder[]): Promise<WorkflowState>
    /** 手動で実行する (始まったらすぐ返る。dry: 試しに実行 / stepMode: 1 手順ずつ) */
    run(id: string, o?: RunOptions): Promise<WorkflowRun>
    /** 前の実行の index 番目の手順から実行し直す */
    rerun(runId: string, index: number, stepMode?: boolean): Promise<WorkflowRun>
    /** 承認 / 却下 / 最後まで */
    decide(runId: string, gateId: string, d: GateDecision, edits?: ReviewItem[]): Promise<void>
    cancel(runId: string): Promise<void>
    /** 書き出したファイルのパス (やめたら null) */
    exportFile(id: string): Promise<string | null>
    importFile(): Promise<Workflow | null>
    saveRecipe(r: Recipe): Promise<WorkflowState>
    removeRecipe(id: string): Promise<WorkflowState>
    exportRecipe(id: string): Promise<string | null>
    importRecipe(): Promise<Recipe | null>
    onState(cb: (s: WorkflowState) => void): () => void
    onRuns(cb: (r: WorkflowRun[]) => void): () => void
    /** 通知が押された (ワークフロー画面を開く) */
    onOpen(cb: (runId: string) => void): () => void
  }
}
