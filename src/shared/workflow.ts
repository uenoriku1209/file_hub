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
  | 'kind'
  | 'ext'
  | 'name'
  | 'path'
  | 'size'
  | 'age'
  | 'content'
  | 'closed'
  | 'newer'
  | 'hasKind'
  | 'hasName'
  | 'count'
  | 'gitChanges'
  | 'weekday'
  | 'hour'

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

type StepBody =
  | { id: string; type: 'filter'; cond: CondGroup }
  /** 当てはまらなければ、ここで終わる (ファイルは絞らない) */
  | { id: string; type: 'if'; cond: CondGroup }
  | {
      id: string
      type: 'pick'
      by: 'name' | 'mtime' | 'size'
      order: 'asc' | 'desc'
      /** 残す件数。0 ならすべて (並べ替えだけ) */
      limit: number
    }
  | { id: string; type: 'move'; dest: string; subfolder: string }
  | { id: string; type: 'copy'; dest: string; subfolder: string }
  | { id: string; type: 'rename'; pattern: string }
  | { id: string; type: 'zip'; dest: string }
  | { id: string; type: 'pdf'; dest: string; skipIfNewer: boolean }
  | { id: string; type: 'trash' }
  | { id: string; type: 'open'; what: 'files' | 'folder' }
  | {
      id: string
      type: 'mkdir'
      /** 作る場所 (空なら対象のフォルダ) */
      parent: string
      name: string
    }
  | {
      id: string
      type: 'sort'
      by: 'kind' | 'ext' | 'year' | 'month' | 'day'
      /** 仕分け先 (空なら対象のフォルダ) */
      dest: string
    }
  | { id: string; type: 'cleanEmpty'; dest: string }
  | { id: string; type: 'unzip'; dest: string; trashAfter: boolean }
  | {
      id: string
      type: 'newDoc'
      kind: 'word' | 'excel' | 'ppt' | 'text'
      /** 作る場所 (空なら対象のフォルダ) */
      dir: string
      name: string
      /** 対象の画像を貼り付ける (Word / PowerPoint / Excel) */
      withImages: boolean
    }
  | { id: string; type: 'list'; dir: string; name: string; format: 'csv' | 'txt' }
  | {
      id: string
      type: 'aiFilter'
      /** 探す内容 (言葉) */
      query: string
      /** 見本のファイル (指定したら言葉より優先) */
      sample: string
      /** similar: 近いものだけ / top: 近い順に先頭の数件 */
      keep: 'similar' | 'top'
      strength: 'strict' | 'normal' | 'loose'
      limit: number
    }
  | {
      id: string
      type: 'aiSort'
      /** 仕分け先 (空なら対象のフォルダ) */
      dest: string
      /** 分ける先の名前 (読点・改行区切り)。空なら仕分け先にあるフォルダ */
      labels: string
      /** どれにも近くないファイルの行き先 (空ならそのまま) */
      other: string
    }
  | {
      id: string
      type: 'aiSummary'
      dir: string
      name: string
      /** 1 件ずつ要約する (オフならまとめて 1 つ) */
      each: boolean
    }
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

/** どの手順にも付けられる設定 */
export interface StepOpts {
  /** 手動で実行するとき、その場で決める項目 (ASK_FIELDS の key) */
  ask?: string[]
  /** 移動・名前の変更などの前に、予定を見せて直せるようにする */
  review?: boolean
}

export type Step = StepBody & StepOpts

export type StepType = Step['type']

/** 自動で動くとき、前に承認を挟む手順 */
export const DANGER_STEPS: StepType[] = ['gitPush', 'command', 'trash', 'cleanEmpty']

/** 出力先・作る場所を持つ手順 (手動で実行するときに、その場で選び直せる) */
export const DEST_FIELD: Partial<Record<StepType, { key: string; label: string; empty: string }>> =
  {
    move: { key: 'dest', label: '移動先', empty: '(未指定)' },
    copy: { key: 'dest', label: 'コピー先', empty: '(未指定)' },
    zip: { key: 'dest', label: 'zip を置く場所', empty: '元のフォルダ' },
    pdf: { key: 'dest', label: 'PDF を置く場所', empty: '元のフォルダ' },
    unzip: { key: 'dest', label: '展開先', empty: '元のフォルダ' },
    sort: { key: 'dest', label: '仕分け先', empty: '対象のフォルダ' },
    cleanEmpty: { key: 'dest', label: '片付けるフォルダ', empty: '対象のフォルダ' },
    mkdir: { key: 'parent', label: 'フォルダを作る場所', empty: '対象のフォルダ' },
    newDoc: { key: 'dir', label: 'ファイルを作る場所', empty: '対象のフォルダ' },
    list: { key: 'dir', label: '一覧を置く場所', empty: '対象のフォルダ' },
    aiSort: { key: 'dest', label: '仕分け先', empty: '対象のフォルダ' },
    aiSummary: { key: 'dir', label: '要約を置く場所', empty: '対象のフォルダ' },
    recipe: { key: 'parentDir', label: 'プロジェクトを作る場所', empty: '(未指定)' }
  }

/** 手順の出力先を、手動の実行で選んだものに置き換える */
export function withDests(steps: Step[], dests: Record<string, string> | undefined): Step[] {
  if (!dests || !Object.keys(dests).length) return steps
  return steps.map((s) => {
    if (s.type === 'parallel') return { ...s, lanes: s.lanes.map((l) => withDests(l, dests)) }
    const f = DEST_FIELD[s.type]
    const v = dests[s.id]
    return f && v ? ({ ...s, [f.key]: v } as Step) : s
  })
}

/* ---------------- 実行時に聞く・確認して直す ---------------- */

export type AskKind = 'folder' | 'file' | 'text'

/** 「実行時に聞く」にできる項目 */
export const ASK_FIELDS: Partial<
  Record<StepType, { key: string; label: string; kind: AskKind; required?: boolean }[]>
> = {
  move: [
    { key: 'dest', label: '移動先', kind: 'folder', required: true },
    { key: 'subfolder', label: 'その中のフォルダ名', kind: 'text' }
  ],
  copy: [
    { key: 'dest', label: 'コピー先', kind: 'folder', required: true },
    { key: 'subfolder', label: 'その中のフォルダ名', kind: 'text' }
  ],
  rename: [{ key: 'pattern', label: '新しい名前', kind: 'text', required: true }],
  zip: [{ key: 'dest', label: 'zip を置く場所', kind: 'folder' }],
  pdf: [{ key: 'dest', label: 'PDF を置く場所', kind: 'folder' }],
  unzip: [{ key: 'dest', label: '展開先', kind: 'folder' }],
  mkdir: [
    { key: 'name', label: 'フォルダの名前', kind: 'text', required: true },
    { key: 'parent', label: '作る場所', kind: 'folder' }
  ],
  sort: [{ key: 'dest', label: '仕分け先', kind: 'folder' }],
  cleanEmpty: [{ key: 'dest', label: '片付けるフォルダ', kind: 'folder' }],
  newDoc: [
    { key: 'name', label: 'ファイル名', kind: 'text', required: true },
    { key: 'dir', label: '作る場所', kind: 'folder' }
  ],
  list: [
    { key: 'name', label: 'ファイル名', kind: 'text' },
    { key: 'dir', label: '置く場所', kind: 'folder' }
  ],
  aiFilter: [
    { key: 'query', label: '探す内容', kind: 'text' },
    { key: 'sample', label: '見本のファイル', kind: 'file' }
  ],
  aiSort: [
    { key: 'labels', label: '分ける先', kind: 'text' },
    { key: 'dest', label: '仕分け先', kind: 'folder' }
  ],
  aiSummary: [
    { key: 'name', label: 'ファイル名', kind: 'text' },
    { key: 'dir', label: '置く場所', kind: 'folder' }
  ],
  gitCommit: [{ key: 'message', label: 'コミットのメッセージ', kind: 'text', required: true }],
  notify: [{ key: 'body', label: '通知の本文', kind: 'text' }]
}

/** 「確認して直す」が使える手順 (ファイルを動かす・名前を変える) */
export const REVIEW_STEPS: StepType[] = ['move', 'copy', 'rename', 'sort', 'aiSort']

/** 確認して直す予定の 1 件 */
export interface ReviewItem {
  from: string
  /** 行き先 (フルパス)。空なら外す */
  to: string
}

/** 「実行時に聞く」項目の一覧 (手順の順) */
export function askedFields(
  steps: Step[]
): { step: Step; key: string; label: string; kind: AskKind; required?: boolean }[] {
  return allSteps(steps).flatMap((s) =>
    (ASK_FIELDS[s.type] ?? []).filter((f) => s.ask?.includes(f.key)).map((f) => ({ step: s, ...f }))
  )
}

/** 手順の項目を、手動の実行で決めた値に置き換える */
export function withFields(
  steps: Step[],
  fields: Record<string, Record<string, string>> | undefined
): Step[] {
  if (!fields || !Object.keys(fields).length) return steps
  return steps.map((s) => {
    if (s.type === 'parallel') return { ...s, lanes: s.lanes.map((l) => withFields(l, fields)) }
    const v = fields[s.id]
    return v ? ({ ...s, ...v } as Step) : s
  })
}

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
  /** この手順のあとの対象のファイル (絞り込み・移動などで変わったときだけ。先頭の 100 件) */
  files?: string[]
  fileCount?: number
}

/** 承認・ステップ実行で止まっているところ */
export interface RunGate {
  id: string
  kind: 'approve' | 'guard' | 'step' | 'review'
  label: string
  message: string
  since: number
  /** 確認して直す: 予定と、行き先の候補 */
  review?: { op: 'move' | 'copy' | 'rename'; items: ReviewItem[]; choices: string[] }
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
  /** 最後に残った対象のファイル (先頭の 100 件) */
  result?: string[]
  resultCount?: number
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
  /** 対象のフォルダ (丸ボタンから: Office / Code で開いているフォルダ) */
  folder?: string
  /** 対象のファイル (選んでいるファイルだけで実行するとき) */
  files?: string[]
  /** 手順の id → その場で選んだ出力先 */
  dests?: Record<string, string>
  /** 手順の id → 「実行時に聞く」項目の値 */
  fields?: Record<string, Record<string, string>>
}

/* ---------------- 部品の一覧 (画面の表示用) ---------------- */

export const TRIGGER_INFO: Record<TriggerType, { label: string; desc: string }> = {
  file: { label: 'ファイルの変化', desc: '監視フォルダで追加・変更されたとき' },
  schedule: { label: '時刻・間隔', desc: '毎日決まった時刻・一定の間隔で' },
  manual: { label: '手動のみ', desc: '一覧のボタン・右下の丸ボタンから実行したときだけ' },
  appStart: { label: 'アプリ起動時', desc: 'File Hub を開いたとき' }
}

type Group = 'flow' | 'ai' | 'file' | 'folder' | 'convert' | 'create' | 'git' | 'dev' | 'other'

export const STEP_INFO: Record<
  StepType,
  { label: string; group: Group; desc: string; perm?: string }
> = {
  filter: { label: '絞り込む', group: 'flow', desc: '条件に当てはまるファイルだけ先へ進める' },
  if: {
    label: 'もし〜なら',
    group: 'flow',
    desc: 'フォルダの中身・件数・曜日などを見て、当てはまらなければ終わる'
  },
  pick: {
    label: '並べ替えて選ぶ',
    group: 'flow',
    desc: '新しい順などに並べて、先頭の数件だけ残す'
  },
  approve: { label: '承認を待つ', group: 'flow', desc: '承認されるまで止めて待つ' },
  wait: { label: '待つ', group: 'flow', desc: '指定した秒数だけ待つ' },
  parallel: { label: '並列', group: 'flow', desc: 'いくつかの流れを同時に進める' },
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
  trash: {
    label: 'ごみ箱へ',
    group: 'file',
    desc: 'ファイルをごみ箱に移す',
    perm: 'ファイルの削除'
  },
  open: {
    label: '開く',
    group: 'file',
    desc: 'ファイルをアプリで開く・フォルダをエクスプローラーで表示する'
  },
  mkdir: {
    label: 'フォルダを作る',
    group: 'folder',
    desc: '日付などの名前でフォルダを作る（後の手順で {{newFolder}} と書ける）',
    perm: 'ファイルの書き込み'
  },
  sort: {
    label: '仕分ける',
    group: 'folder',
    desc: '種類・拡張子・日付ごとのフォルダへ分けて移す',
    perm: 'ファイルの移動'
  },
  cleanEmpty: {
    label: '空フォルダを掃除',
    group: 'folder',
    desc: '中身のないフォルダをごみ箱へ移す',
    perm: 'ファイルの削除'
  },
  pdf: {
    label: 'PDF に変換',
    group: 'convert',
    desc: 'Office 文書・画像を PDF にする',
    perm: 'ファイルの書き込み'
  },
  zip: {
    label: 'zip に圧縮',
    group: 'convert',
    desc: 'まとめて 1 つの zip にする',
    perm: 'ファイルの書き込み'
  },
  unzip: {
    label: '展開',
    group: 'convert',
    desc: 'zip などの圧縮ファイルを展開する',
    perm: 'ファイルの書き込み'
  },
  newDoc: {
    label: '新しいファイル',
    group: 'create',
    desc: 'Word・Excel・PowerPoint・テキストを作る（対象の画像を貼り付けることも）',
    perm: 'ファイルの書き込み'
  },
  list: {
    label: '一覧を書き出す',
    group: 'create',
    desc: '対象のファイルの名前・サイズ・更新日時を CSV / テキストにする',
    perm: 'ファイルの書き込み'
  },
  aiFilter: {
    label: '意味で絞り込む',
    group: 'ai',
    desc: '言葉や見本のファイルに内容が近いものだけ残す（索引は不要）',
    perm: 'AI (このパソコン内)'
  },
  aiSort: {
    label: '意味で仕分ける',
    group: 'ai',
    desc: '内容がいちばん近いフォルダへ分けて移す',
    perm: 'ファイルの移動・AI (このパソコン内)'
  },
  aiSummary: {
    label: '要約を書き出す',
    group: 'ai',
    desc: '対象のファイルを要約して、メモ (.md) に書き出す',
    perm: 'ファイルの書き込み・AI (このパソコン内)'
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
    group: 'dev',
    desc: 'ターミナルのコマンドを実行する',
    perm: 'コマンドの実行'
  },
  notify: { label: '通知', group: 'other', desc: 'デスクトップに通知を出す' }
}

export const STEP_GROUPS: { id: Group; label: string }[] = [
  { id: 'flow', label: '流れ・条件' },
  { id: 'ai', label: 'AI（このパソコン内）' },
  { id: 'file', label: 'ファイル' },
  { id: 'folder', label: 'フォルダ・整理' },
  { id: 'convert', label: '変換・圧縮' },
  { id: 'create', label: '作成・書き出し' },
  { id: 'git', label: 'Git' },
  { id: 'dev', label: '開発' },
  { id: 'other', label: 'お知らせ' }
]

export type CondGroupId = 'file' | 'state' | 'folder' | 'time'

export const COND_GROUPS: { id: CondGroupId; label: string }[] = [
  { id: 'file', label: 'ファイル' },
  { id: 'state', label: 'ファイルの状態' },
  { id: 'folder', label: 'フォルダ・全体' },
  { id: 'time', label: '日時' }
]

export const COND_FIELDS: {
  id: CondField
  label: string
  ops: { id: string; label: string }[]
  hint?: string
  /** ファイルごとに見る (false なら実行全体で 1 回だけ見る) */
  perFile: boolean
  group: CondGroupId
}[] = [
  {
    id: 'kind',
    label: '種類',
    ops: [
      { id: 'is', label: 'が' },
      { id: 'not', label: 'でない' }
    ],
    perFile: true,
    group: 'file'
  },
  {
    id: 'ext',
    label: '拡張子',
    ops: [
      { id: 'is', label: 'が' },
      { id: 'not', label: 'でない' }
    ],
    hint: 'png, jpg',
    perFile: true,
    group: 'file'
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
    perFile: true,
    group: 'file'
  },
  {
    id: 'path',
    label: 'フォルダ',
    ops: [
      { id: 'contains', label: 'の中にある' },
      { id: 'not', label: 'の中にない' }
    ],
    hint: '提出',
    perFile: true,
    group: 'file'
  },
  {
    id: 'size',
    label: 'サイズ (KB)',
    ops: [
      { id: 'gt', label: 'より大きい' },
      { id: 'lt', label: 'より小さい' }
    ],
    perFile: true,
    group: 'state'
  },
  {
    id: 'age',
    label: '更新から (日)',
    ops: [
      { id: 'lt', label: '日以内に更新' },
      { id: 'gt', label: '日以上たっている' }
    ],
    hint: '7',
    perFile: true,
    group: 'state'
  },
  {
    id: 'content',
    label: '中身の文字',
    ops: [
      { id: 'contains', label: 'を含む' },
      { id: 'not', label: 'を含まない' }
    ],
    hint: '請求書',
    perFile: true,
    group: 'state'
  },
  {
    id: 'closed',
    label: 'アプリで閉じている',
    ops: [{ id: 'is', label: '' }],
    perFile: true,
    group: 'state'
  },
  {
    id: 'newer',
    label: '出力より新しい',
    ops: [{ id: 'is', label: '' }],
    hint: 'pdf',
    perFile: true,
    group: 'state'
  },
  {
    id: 'hasKind',
    label: 'フォルダに次の種類',
    ops: [
      { id: 'is', label: 'がある' },
      { id: 'not', label: 'がない' }
    ],
    perFile: false,
    group: 'folder'
  },
  {
    id: 'hasName',
    label: 'フォルダに次の名前',
    ops: [
      { id: 'is', label: 'がある' },
      { id: 'not', label: 'がない' }
    ],
    hint: '*.pptx, 提出用*',
    perFile: false,
    group: 'folder'
  },
  {
    id: 'count',
    label: '対象の件数',
    ops: [
      { id: 'gt', label: '件以上' },
      { id: 'lt', label: '件未満' }
    ],
    hint: '1',
    perFile: false,
    group: 'folder'
  },
  {
    id: 'gitChanges',
    label: 'git の未記録の変更',
    ops: [
      { id: 'is', label: 'がある' },
      { id: 'not', label: 'がない' }
    ],
    perFile: false,
    group: 'folder'
  },
  {
    id: 'weekday',
    label: '曜日',
    ops: [
      { id: 'is', label: 'が' },
      { id: 'not', label: 'でない' }
    ],
    hint: '月,火,水,木,金',
    perFile: false,
    group: 'time'
  },
  {
    id: 'hour',
    label: '時刻 (時)',
    ops: [
      { id: 'gt', label: '以降' },
      { id: 'lt', label: 'より前' }
    ],
    perFile: false,
    group: 'time'
  }
]

export const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土']

/** 文中の {{名前}} を置き換える */
export function fillTemplate(t: string, vars: Record<string, string>): string {
  return t.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (m, k: string) => (k in vars ? vars[k] : m))
}

export const PICK_BY: Record<Extract<Step, { type: 'pick' }>['by'], string> = {
  name: '名前',
  mtime: '更新日時',
  size: 'サイズ'
}
export const SORT_BY: Record<Extract<Step, { type: 'sort' }>['by'], string> = {
  kind: '種類',
  ext: '拡張子',
  year: '年',
  month: '年月',
  day: '日付'
}
export const DOC_KIND: Record<Extract<Step, { type: 'newDoc' }>['kind'], string> = {
  word: 'Word',
  excel: 'Excel',
  ppt: 'PowerPoint',
  text: 'テキスト'
}

export const AI_STRENGTH: Record<Extract<Step, { type: 'aiFilter' }>['strength'], string> = {
  strict: '厳しめ',
  normal: 'ふつう',
  loose: 'ゆるめ'
}

/** 「見積書、請求書\n議事録」→ ['見積書', '請求書', '議事録'] */
export function splitLabels(t: string): string[] {
  return [
    ...new Set(
      t
        .split(/[、,，\n]/)
        .map((x) => x.trim().replace(/[\\/:*?"<>|]/g, '_'))
        .filter(Boolean)
    )
  ]
}

/** 手順の一行説明 */
export function stepSummary(s: Step, recipes: Recipe[] = []): string {
  const asked = (ASK_FIELDS[s.type] ?? []).filter((f) => s.ask?.includes(f.key))
  const extra = [
    asked.length ? `${asked.map((f) => f.label).join('・')}は実行時に決める` : '',
    s.review ? '確かめてから動かす' : ''
  ].filter(Boolean)
  // 実行時に決める出力先は「未指定」と出さない
  if ((s.type === 'move' || s.type === 'copy') && s.ask?.includes('dest')) return extra.join('・')
  const body = stepBody(s, recipes)
  return extra.length ? `${body}・${extra.join('・')}` : body
}

function stepBody(s: Step, recipes: Recipe[]): string {
  switch (s.type) {
    case 'filter':
    case 'if':
      return condSummary(s.cond) || '条件なし'
    case 'pick': {
      const big = s.by === 'mtime' ? '新しい' : s.by === 'size' ? '大きい' : '後ろの'
      const small = s.by === 'mtime' ? '古い' : s.by === 'size' ? '小さい' : '前の'
      return (
        `${PICK_BY[s.by]}の${s.order === 'desc' ? big : small}順` +
        (s.limit > 0 ? `・先頭 ${s.limit} 件` : '')
      )
    }
    case 'open':
      return s.what === 'files' ? '対象のファイルをアプリで開く' : 'フォルダを表示する'
    case 'mkdir':
      return s.name || '(名前未指定)'
    case 'sort':
      return `${SORT_BY[s.by]}ごとのフォルダへ`
    case 'cleanEmpty':
      return s.dest || '対象のフォルダ'
    case 'unzip':
      return (s.dest || '元のフォルダに展開') + (s.trashAfter ? '・元はごみ箱へ' : '')
    case 'newDoc':
      return `${DOC_KIND[s.kind]}: ${s.name || '(名前未指定)'}`
    case 'list':
      return `${s.name || 'ファイル一覧'}.${s.format}`
    case 'aiFilter': {
      const what = s.sample
        ? `「${s.sample.split(/[\\/]/).pop()}」に似ている`
        : `「${s.query || '…'}」に近い`
      return s.keep === 'top'
        ? `${what}順に ${s.limit} 件`
        : `${what}もの（${AI_STRENGTH[s.strength]}）`
    }
    case 'aiSort':
      return (
        (s.labels.trim()
          ? splitLabels(s.labels).join('・')
          : `${s.dest || '対象のフォルダ'} にあるフォルダ`) + 'へ'
      )
    case 'aiSummary':
      return `${s.name || '要約'}.md` + (s.each ? '・1 件ずつ' : '・まとめて')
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
    const kinds = (): string =>
      r.value
        .split(',')
        .filter(Boolean)
        .map((v) => FILE_KINDS.find((x) => x.id === v.trim())?.label ?? v)
        .join('・')
    if (r.field === 'kind') return `種類${op}${kinds()}`
    if (r.field === 'hasKind') return `フォルダに${kinds() || '(種類未選択)'}${op}`
    if (r.field === 'hasName') return `フォルダに「${r.value || '*'}」${op}`
    if (r.field === 'gitChanges') return `git の変更${op}`
    if (r.field === 'age')
      return r.op === 'lt' ? `${r.value || 0} 日以内に更新` : `更新から ${r.value || 0} 日以上`
    if (r.field === 'count') return `対象が ${r.value || 0} ${op}`
    if (r.field === 'content') return `中身に「${r.value}」${op}`
    if (r.field === 'closed') return '閉じている'
    if (r.field === 'newer') return `${r.value || 'pdf'} より新しい`
    return `${f.label}${r.value ? ` ${r.value} ` : ''}${op}`
  })
  return parts.filter(Boolean).join(g.mode === 'all' ? ' かつ ' : ' または ')
}
