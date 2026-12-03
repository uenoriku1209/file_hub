// ワークフロー (きっかけ → 手順を左から右へ。並列ブロックで枝分かれ) の共通定義。
// メイン / レンダラー両方から使う
import type { AppTemplate, PackageManager } from './devenv'

/* ---------------- 監視フォルダ ---------------- */

export interface WatchFolder {
  id: string
  path: string
  /** 一時停止中 (ワークフローがオンでも監視しない) */
  paused?: boolean
  /** 起動時に、アプリを閉じていた間に変わったファイルも処理する */
  catchUp?: boolean
}

/* ---------------- ファイルの種類 ---------------- */

export const FILE_KINDS: { id: string; label: string; exts: string[] }[] = [
  {
    id: 'image',
    label: '画像',
    exts: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'avif', 'svg', 'heic', 'tif', 'tiff', 'ico']
  },
  { id: 'word', label: 'Word', exts: ['docx', 'doc', 'docm', 'rtf', 'odt'] },
  { id: 'excel', label: 'Excel', exts: ['xlsx', 'xlsm', 'xls', 'csv', 'ods'] },
  { id: 'ppt', label: 'PowerPoint', exts: ['pptx', 'pptm', 'ppt', 'odp'] },
  { id: 'pdf', label: 'PDF', exts: ['pdf'] },
  { id: 'text', label: 'テキスト', exts: ['txt', 'md', 'markdown', 'log', 'tsv'] },
  {
    id: 'code',
    label: 'コード',
    exts: [
      'ts',
      'tsx',
      'js',
      'jsx',
      'mjs',
      'cjs',
      'py',
      'c',
      'h',
      'cpp',
      'hpp',
      'cs',
      'java',
      'kt',
      'go',
      'rs',
      'html',
      'css',
      'scss',
      'json',
      'yaml',
      'yml',
      'toml',
      'sql',
      'sh',
      'ps1',
      'rb',
      'php',
      'swift',
      'ipynb'
    ]
  },
  { id: 'video', label: '動画', exts: ['mp4', 'm4v', 'webm', 'mov', 'mkv', 'avi'] },
  { id: 'audio', label: '音声', exts: ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus'] },
  { id: 'archive', label: '圧縮', exts: ['zip', '7z', 'rar', 'tar', 'gz', 'tgz'] }
]

export function kindOfExt(ext: string): string | null {
  const e = ext.toLowerCase()
  return FILE_KINDS.find((k) => k.exts.includes(e))?.id ?? null
}

/* ---------------- きっかけ ---------------- */

export type FileEvent = 'add' | 'change' | 'remove'

/** 手動で実行するときに聞く項目 ({{input.key}} で使える) */
export interface RunInput {
  key: string
  label: string
  kind: 'text' | 'folder'
  default: string
}

export type Trigger =
  | {
      type: 'file'
      folderId: string
      events: FileEvent[]
      /** 種類 (FILE_KINDS の id)。空ならすべて */
      kinds: string[]
      /** 名前・パスの絞り込み (*.png, report/** など。, 区切り)。空ならすべて */
      pattern: string
      /** サブフォルダの中も見る */
      subfolders: boolean
      /** 変化が止まってから待つ秒数 (まとめて 1 回にする) */
      quietSec: number
      /** Office などで開いている間は待つ (閉じてから実行) */
      whenClosed: boolean
    }
  | {
      type: 'schedule'
      mode: 'interval' | 'daily'
      minutes: number
      time: string
      /** 動かす曜日 (0=日〜6=土)。空なら毎日 */
      weekdays?: number[]
      /** アプリを閉じていて逃した予定を、起動時に 1 回だけ実行する */
      catchUp?: boolean
      folderId?: string
    }
  | { type: 'manual'; folderId?: string; inputs?: RunInput[] }
  | { type: 'appStart'; folderId?: string }

export type TriggerType = Trigger['type']

/** 自動で動くきっかけか (手動以外) */
export const isAutoTrigger = (t: Trigger): boolean => t.type !== 'manual'

/* ---------------- 条件 ---------------- */

export type CondField =
  'kind' | 'ext' | 'name' | 'path' | 'size' | 'closed' | 'newer' | 'weekday' | 'hour'

export interface CondRule {
  field: CondField
  /** is / not / contains / starts / ends / glob / gt / lt */
  op: string
  value: string
}

export interface CondGroup {
  mode: 'all' | 'any'
  rules: (CondRule | CondGroup)[]
}

export const isGroup = (r: CondRule | CondGroup): r is CondGroup => 'mode' in r

/* ---------------- 手順 ---------------- */

export type Step =
  | { id: string; type: 'filter'; cond: CondGroup }
  | { id: string; type: 'move'; dest: string; subfolder: string }
  | { id: string; type: 'copy'; dest: string; subfolder: string }
  | { id: string; type: 'rename'; pattern: string }
  | { id: string; type: 'zip'; dest: string }
  | { id: string; type: 'pdf'; dest: string; skipIfNewer: boolean }
  | { id: string; type: 'trash' }
  | { id: string; type: 'gitCommit'; repo: string; message: string; scope: 'files' | 'all' }
  | { id: string; type: 'gitPush'; repo: string }
  | { id: string; type: 'gitPull'; repo: string }
  | { id: string; type: 'command'; command: string; cwd: string }
  | { id: string; type: 'notify'; title: string; body: string }
  | { id: string; type: 'wait'; sec: number }
  | {
      id: string
      type: 'approve'
      message: string
      /** 待つ上限 (分)。0 なら無制限 */
      timeoutMin: number
      onTimeout: 'stop' | 'continue'
    }
  | {
      id: string
      type: 'recipe'
      recipeId: string
      /** 作る場所 (親フォルダ) */
      parentDir: string
      /** プロジェクト名 */
      name: string
    }
  | {
      id: string
      type: 'parallel'
      /** それぞれのレーンの手順 (並列の中に並列は置けない) */
      lanes: Step[][]
      /** all: すべて終わったら次へ / any: どれか 1 つ成功したら次へ */
      join: 'all' | 'any'
    }

export type StepType = Step['type']

/** 自動で動くとき、前に承認を挟む手順 */
export const DANGER_STEPS: StepType[] = ['gitPush', 'command', 'trash']

export interface Workflow {
  id: string
  name: string
  enabled: boolean
  version: 1
  trigger: Trigger
  steps: Step[]
  /** 自動で動くとき、危険な手順 (push・コマンド・ごみ箱) の前に承認を挟む (既定: オン) */
  guard?: boolean
  updatedAt: number
}

/** 書き出し用 (共有するファイルの中身) */
export interface WorkflowExport {
  format: 'filehub-flow'
  version: 1
  workflow: Omit<Workflow, 'id' | 'enabled' | 'updatedAt'>
  /** 監視フォルダのパス (読み込み先の PC に合わせて選び直す) */
  folderPath?: string
  /** 使っているレシピ (一緒に共有する) */
  recipes?: Recipe[]
}

/** すべての手順 (並列の中も) */
export function allSteps(steps: Step[]): Step[] {
  return steps.flatMap((s) => (s.type === 'parallel' ? [s, ...s.lanes.flat()] : [s]))
}

/* ---------------- レシピ (開発環境の作り方) ---------------- */

export interface Recipe {
  id: string
  name: string
  description: string
  /** python: uv のプロジェクト / app: Node のひな形 / empty: 空のフォルダ */
  base: 'python' | 'app' | 'empty'
  /** python: "3.12" など */
  python: string
  layout: 'app' | 'lib'
  /** app: ひな形 */
  template: AppTemplate
  manager: PackageManager
  /** 最初に入れるライブラリ */
  packages: string[]
  /** 開発用のライブラリ */
  devPackages: string[]
  /** 追加のファイル ({{name}} が使える) */
  files: { path: string; content: string }[]
  git: {
    init: boolean
    /** 最初のコミットを作る */
    firstCommit: boolean
    /** リモートの URL ({{name}} が使える)。空なら登録しない (push は別の手順で) */
    remoteUrl: string
  }
  /** .devcontainer/devcontainer.json を作る (Docker で環境を揃える) */
  devcontainer: boolean
  /** 最後に実行するコマンド (1 行 1 つ) */
  commands: string[]
  updatedAt: number
}

export interface RecipeExport {
  format: 'filehub-recipe'
  version: 1
  recipe: Omit<Recipe, 'id' | 'updatedAt'>
}

/** レシピで行うこと (画面の表示用) */
export function recipeSteps(r: Recipe): string[] {
  const out: string[] = []
  if (r.base === 'python') out.push(`uv で Python ${r.python} のプロジェクトを作る`)
  else if (r.base === 'app') out.push(`${r.template} のひな形を作る（${r.manager}）`)
  else out.push('フォルダを作る')
  if (r.packages.length) out.push(`ライブラリ: ${r.packages.join(' ')}`)
  if (r.devPackages.length) out.push(`開発用: ${r.devPackages.join(' ')}`)
  if (r.files.length) out.push(`ファイル: ${r.files.map((f) => f.path).join(', ')}`)
  if (r.devcontainer) out.push('devcontainer.json を作る')
  for (const c of r.commands) if (c.trim()) out.push(`$ ${c.trim()}`)
  if (r.git.init) out.push('git init')
  if (r.git.init && r.git.firstCommit) out.push('最初のコミット')
  if (r.git.init && r.git.remoteUrl.trim()) out.push(`リモート登録: ${r.git.remoteUrl}`)
  return out
}

/* ---------------- 実行履歴 ---------------- */

export type RunStatus = 'running' | 'waiting' | 'ok' | 'error' | 'skipped' | 'stopped'

export interface RunStepLog {
  label: string
  status: 'ok' | 'error' | 'skipped'
  message: string
  ms: number
  /** どの手順か (編集画面で手順ごとに結果を出す) */
  stepId?: string
  /** 一番上の手順の番号 (途中から再実行に使う) */
  index?: number
  /** 並列の中ならレーンの番号 (1 から) */
  lane?: number
}

/** 承認・ステップ実行で止まっているところ */
export interface RunGate {
  id: string
  kind: 'approve' | 'guard' | 'step'
  label: string
  message: string
  since: number
  /** この時刻を過ぎたら自動で決める */
  deadline?: number
  stepId?: string
}

/** 各手順に渡したもの (途中から再実行に使う) */
export interface RunSnapshot {
  files: string[]
  removed: string[]
  inputs: Record<string, string>
}

export interface WorkflowRun {
  id: string
  workflowId: string
  name: string
  /** 何がきっかけか (人に見せる文) */
  cause: string
  dryRun: boolean
  stepMode?: boolean
  startedAt: number
  endedAt?: number
  status: RunStatus
  steps: RunStepLog[]
  /** 対象になったファイル (最初の数件) */
  files: string[]
  /** 止まって待っているところ */
  gates?: RunGate[]
  /** 一番上の手順の番号 → その手順に渡したもの */
  snaps?: Record<number, RunSnapshot>
}

export type GateDecision = 'ok' | 'stop' | 'all'

export interface WorkflowState {
  folders: WatchFolder[]
  workflows: Workflow[]
  recipes: Recipe[]
  /** 今動いている監視フォルダの id */
  watching: string[]
}

export interface RunOptions {
  dry?: boolean
  /** 1 手順ずつ止めながら実行する */
  stepMode?: boolean
  /** 手動の入力 */
  inputs?: Record<string, string>
}

/* ---------------- 部品の一覧 (画面の表示用) ---------------- */

export const TRIGGER_INFO: Record<TriggerType, { label: string; desc: string }> = {
  file: { label: 'ファイルの変化', desc: '監視フォルダで追加・変更されたとき' },
  schedule: { label: '時刻・間隔', desc: '毎日決まった時刻・一定の間隔で' },
  manual: { label: '手動のみ', desc: 'ボタン・丸ボタンから実行したときだけ' },
  appStart: { label: 'アプリ起動時', desc: 'File Hub を開いたとき' }
}

type Group = 'flow' | 'file' | 'git' | 'dev' | 'other'

export const STEP_INFO: Record<
  StepType,
  { label: string; group: Group; desc: string; perm?: string }
> = {
  filter: { label: '条件', group: 'flow', desc: '当てはまるファイルだけ先へ進める' },
  approve: { label: '承認を待つ', group: 'flow', desc: '承認されるまで止めて待つ' },
  parallel: { label: '並列', group: 'flow', desc: 'いくつかの流れを同時に進める' },
  wait: { label: '待つ', group: 'flow', desc: '指定した秒数だけ待つ' },
  move: { label: '移動', group: 'file', desc: 'フォルダへ移す', perm: 'ファイルの移動' },
  copy: {
    label: 'コピー',
    group: 'file',
    desc: 'フォルダへコピーする',
    perm: 'ファイルの書き込み'
  },
  rename: {
    label: '名前の変更',
    group: 'file',
    desc: '日付や番号を付けた名前にする',
    perm: 'ファイルの移動'
  },
  zip: {
    label: 'zip に圧縮',
    group: 'file',
    desc: 'まとめて 1 つの zip にする',
    perm: 'ファイルの書き込み'
  },
  pdf: {
    label: 'PDF に変換',
    group: 'file',
    desc: 'Office 文書・画像を PDF にする',
    perm: 'ファイルの書き込み'
  },
  trash: {
    label: 'ごみ箱へ',
    group: 'file',
    desc: 'ファイルをごみ箱に移す',
    perm: 'ファイルの削除'
  },
  gitCommit: { label: 'git commit', group: 'git', desc: '変更を記録する', perm: 'git' },
  gitPush: {
    label: 'git push',
    group: 'git',
    desc: 'リモートへ送る',
    perm: 'ネットワーク (git push)'
  },
  gitPull: {
    label: 'git pull',
    group: 'git',
    desc: 'リモートから取り込む',
    perm: 'ネットワーク (git pull)'
  },
  recipe: {
    label: 'レシピで環境を作る',
    group: 'dev',
    desc: 'レシピどおりに開発環境を作る',
    perm: 'プロジェクトの作成 (パッケージのダウンロード)'
  },
  command: {
    label: 'コマンド実行',
    group: 'other',
    desc: 'ターミナルのコマンドを実行する',
    perm: 'コマンドの実行'
  },
  notify: { label: '通知', group: 'other', desc: 'デスクトップに通知を出す' }
}

export const STEP_GROUPS: { id: Group; label: string }[] = [
  { id: 'flow', label: '流れ' },
  { id: 'file', label: 'ファイル' },
  { id: 'git', label: 'Git' },
  { id: 'dev', label: '開発環境' },
  { id: 'other', label: 'その他' }
]

export const COND_FIELDS: {
  id: CondField
  label: string
  ops: { id: string; label: string }[]
  hint?: string
  perFile: boolean
}[] = [
  {
    id: 'kind',
    label: '種類',
    ops: [
      { id: 'is', label: 'が' },
      { id: 'not', label: 'でない' }
    ],
    perFile: true
  },
  {
    id: 'ext',
    label: '拡張子',
    ops: [
      { id: 'is', label: 'が' },
      { id: 'not', label: 'でない' }
    ],
    hint: 'png, jpg',
    perFile: true
  },
  {
    id: 'name',
    label: '名前',
    ops: [
      { id: 'contains', label: 'を含む' },
      { id: 'starts', label: 'で始まる' },
      { id: 'ends', label: 'で終わる (拡張子を除く)' },
      { id: 'glob', label: 'に一致 (*)' },
      { id: 'not', label: 'を含まない' }
    ],
    perFile: true
  },
  {
    id: 'path',
    label: 'フォルダ',
    ops: [
      { id: 'contains', label: 'の中にある' },
      { id: 'not', label: 'の中にない' }
    ],
    hint: '提出',
    perFile: true
  },
  {
    id: 'size',
    label: 'サイズ (KB)',
    ops: [
      { id: 'gt', label: 'より大きい' },
      { id: 'lt', label: 'より小さい' }
    ],
    perFile: true
  },
  { id: 'closed', label: 'アプリで閉じている', ops: [{ id: 'is', label: '' }], perFile: true },
  {
    id: 'newer',
    label: '出力より新しい',
    ops: [{ id: 'is', label: '' }],
    hint: 'pdf',
    perFile: true
  },
  {
    id: 'weekday',
    label: '曜日',
    ops: [
      { id: 'is', label: 'が' },
      { id: 'not', label: 'でない' }
    ],
    hint: '月,火,水,木,金',
    perFile: false
  },
  {
    id: 'hour',
    label: '時刻 (時)',
    ops: [
      { id: 'gt', label: '以降' },
      { id: 'lt', label: 'より前' }
    ],
    perFile: false
  }
]

export const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土']

/** 文中の {{名前}} を置き換える */
export function fillTemplate(t: string, vars: Record<string, string>): string {
  return t.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (m, k: string) => (k in vars ? vars[k] : m))
}

/** 手順の一行説明 */
export function stepSummary(s: Step, recipes: Recipe[] = []): string {
  switch (s.type) {
    case 'filter':
      return condSummary(s.cond) || '条件なし'
    case 'move':
    case 'copy':
      return (s.dest || '(フォルダ未指定)') + (s.subfolder ? `\\${s.subfolder}` : '')
    case 'rename':
      return s.pattern || '(未指定)'
    case 'zip':
      return s.dest || '元のフォルダに作る'
    case 'pdf':
      return (s.dest || '元のフォルダに作る') + (s.skipIfNewer ? '・新しければ飛ばす' : '')
    case 'trash':
      return '対象のファイル'
    case 'gitCommit':
      return s.message || '(メッセージ未指定)'
    case 'gitPush':
    case 'gitPull':
      return s.repo || 'ファイルのあるリポジトリ'
    case 'command':
      return s.command || '(未指定)'
    case 'notify':
      return s.title || '(未指定)'
    case 'wait':
      return `${s.sec} 秒`
    case 'approve':
      return (s.message || '承認を待つ') + (s.timeoutMin ? `（${s.timeoutMin} 分まで）` : '')
    case 'recipe':
      return recipes.find((r) => r.id === s.recipeId)?.name ?? '(レシピ未選択)'
    case 'parallel':
      return `${s.lanes.length} レーン・${s.join === 'all' ? 'すべて終わったら次へ' : 'どれか 1 つで次へ'}`
  }
}

export function condSummary(g: CondGroup): string {
  const parts = g.rules.map((r) => {
    if (isGroup(r)) return `(${condSummary(r)})`
    const f = COND_FIELDS.find((x) => x.id === r.field)
    if (!f) return ''
    const op = f.ops.find((o) => o.id === r.op)?.label ?? ''
    if (r.field === 'kind') {
      const k = r.value
        .split(',')
        .map((v) => FILE_KINDS.find((x) => x.id === v.trim())?.label ?? v)
        .join('・')
      return `種類${op}${k}`
    }
    if (r.field === 'closed') return '閉じている'
    if (r.field === 'newer') return `${r.value || 'pdf'} より新しい`
    return `${f.label}${r.value ? ` ${r.value} ` : ''}${op}`
  })
  return parts.filter(Boolean).join(g.mode === 'all' ? ' かつ ' : ' または ')
}
