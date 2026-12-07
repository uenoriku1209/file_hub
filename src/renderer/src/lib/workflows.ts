/** ワークフロー画面で使う状態・ひな形 */
import { useEffect, useState } from 'react'
import {
  allSteps,
  STEP_INFO,
  TRIGGER_INFO,
  type Recipe,
  type Step,
  type StepType,
  type Trigger,
  type TriggerType,
  type Workflow,
  type WorkflowRun,
  type WorkflowState
} from '../../../shared/workflow'

export const newId = (): string => Math.random().toString(36).slice(2, 10)

/** メインプロセスの状態 (監視フォルダ・ワークフロー・レシピ・実行履歴) を受け取り続ける */
export function useWorkflowData(): {
  state: WorkflowState | null
  runs: WorkflowRun[]
} {
  const [state, setState] = useState<WorkflowState | null>(null)
  const [runs, setRuns] = useState<WorkflowRun[]>([])
  useEffect(() => {
    let alive = true
    window.api.workflows.state().then((s) => alive && setState(s))
    window.api.workflows.runs().then((r) => alive && setRuns(r))
    const a = window.api.workflows.onState(setState)
    const b = window.api.workflows.onRuns(setRuns)
    return () => {
      alive = false
      a()
      b()
    }
  }, [])
  return { state, runs }
}

export function newTrigger(type: TriggerType, folderId = ''): Trigger {
  switch (type) {
    case 'file':
      return {
        type,
        folderId,
        events: ['add', 'change'],
        kinds: [],
        pattern: '',
        subfolders: true,
        quietSec: 5,
        whenClosed: true
      }
    case 'schedule':
      return {
        type,
        mode: 'daily',
        minutes: 60,
        time: '23:00',
        weekdays: [],
        catchUp: false,
        folderId
      }
    case 'manual':
      return { type, folderId, inputs: [] }
    case 'appStart':
      return { type, folderId }
  }
}

export function newStep(type: StepType): Step {
  const id = newId()
  switch (type) {
    case 'filter':
      return {
        id,
        type,
        cond: { mode: 'all', rules: [{ field: 'kind', op: 'is', value: 'image' }] }
      }
    case 'if':
      return {
        id,
        type,
        cond: { mode: 'all', rules: [{ field: 'hasKind', op: 'is', value: 'ppt' }] }
      }
    case 'pick':
      return { id, type, by: 'mtime', order: 'desc', limit: 1 }
    case 'open':
      return { id, type, what: 'folder' }
    case 'mkdir':
      return { id, type, parent: '', name: '{{date}}' }
    case 'sort':
      return { id, type, by: 'kind', dest: '' }
    case 'cleanEmpty':
      return { id, type, dest: '' }
    case 'unzip':
      return { id, type, dest: '', trashAfter: false }
    case 'newDoc':
      return { id, type, kind: 'ppt', dir: '', name: '{{date}}_資料', withImages: false }
    case 'list':
      return { id, type, dir: '', name: 'ファイル一覧_{{date}}', format: 'csv' }
    case 'aiFilter':
      return {
        id,
        type,
        query: '',
        sample: '',
        keep: 'similar',
        strength: 'normal',
        limit: 5
      }
    case 'aiSort':
      return { id, type, dest: '', labels: '', other: 'その他' }
    case 'aiSummary':
      return { id, type, dir: '', name: '要約_{{date}}', each: false }
    case 'move':
    case 'copy':
      return { id, type, dest: '', subfolder: '' }
    case 'rename':
      return { id, type, pattern: '{{date}}_{{name}}{{ext}}' }
    case 'zip':
      return { id, type, dest: '' }
    case 'pdf':
      return { id, type, dest: '', skipIfNewer: true }
    case 'trash':
      return { id, type }
    case 'gitCommit':
      return { id, type, repo: '', message: 'auto: {{names}}', scope: 'files' }
    case 'gitPush':
    case 'gitPull':
      return { id, type, repo: '' }
    case 'command':
      return { id, type, command: '', cwd: '' }
    case 'notify':
      return { id, type, title: '{{workflow}}', body: '{{count}} 件を処理しました' }
    case 'wait':
      return { id, type, sec: 10 }
    case 'approve':
      return { id, type, message: '続けてよいですか？', timeoutMin: 0, onTimeout: 'stop' }
    case 'recipe':
      return { id, type, recipeId: '', parentDir: '{{input.folder}}', name: '{{input.name}}' }
    case 'parallel':
      return { id, type, lanes: [[], []], join: 'all' }
  }
}

export function blankWorkflow(name = '新しいワークフロー'): Workflow {
  return {
    id: newId(),
    name,
    enabled: false,
    version: 1,
    trigger: newTrigger('file'),
    steps: [],
    guard: true,
    updatedAt: Date.now()
  }
}

export const TEMPLATES: { id: string; label: string; desc: string; make: () => Workflow }[] = [
  {
    id: 'image-git',
    label: '画像を移動してコミット & プッシュ',
    desc: '出力された画像を別のフォルダへ移し、そのリポジトリに記録して送る',
    make: () => ({
      ...blankWorkflow('画像を移動してコミット & プッシュ'),
      trigger: {
        ...newTrigger('file'),
        events: ['add'],
        kinds: ['image'],
        quietSec: 10,
        whenClosed: false
      } as Trigger,
      steps: [
        { ...newStep('move'), dest: '' } as Step,
        { ...newStep('gitCommit'), message: '画像を追加: {{names}}' } as Step,
        newStep('gitPush'),
        newStep('notify')
      ]
    })
  },
  {
    id: 'word-pdf',
    label: 'Word を閉じたら PDF に',
    desc: '保存して閉じた Word を、PDF より新しいときだけ変換する',
    make: () => ({
      ...blankWorkflow('Word を閉じたら PDF に'),
      trigger: {
        ...newTrigger('file'),
        kinds: ['word'],
        quietSec: 5,
        whenClosed: true
      } as Trigger,
      steps: [
        {
          id: newId(),
          type: 'filter',
          cond: {
            mode: 'all',
            rules: [
              { field: 'closed', op: 'is', value: '' },
              { field: 'newer', op: 'is', value: 'pdf' }
            ]
          }
        },
        newStep('pdf'),
        { ...newStep('notify'), body: '{{count}} 件を PDF にしました' } as Step
      ]
    })
  },
  {
    id: 'backup',
    label: '平日の夜に zip でバックアップ',
    desc: '月〜金の決まった時刻に、フォルダのファイルを zip にまとめる',
    make: () => ({
      ...blankWorkflow('平日の夜に zip でバックアップ'),
      trigger: { ...newTrigger('schedule'), weekdays: [1, 2, 3, 4, 5], catchUp: true } as Trigger,
      steps: [{ ...newStep('zip'), dest: 'backup' } as Step, newStep('notify')]
    })
  },
  {
    id: 'sort-downloads',
    label: 'ダウンロードの PDF を仕分け',
    desc: '追加された PDF を日付のフォルダへ移す',
    make: () => ({
      ...blankWorkflow('ダウンロードの PDF を仕分け'),
      trigger: {
        ...newTrigger('file'),
        events: ['add'],
        kinds: ['pdf'],
        subfolders: false,
        whenClosed: false
      } as Trigger,
      steps: [{ ...newStep('move'), dest: 'PDF', subfolder: '{{date}}' } as Step]
    })
  }
]

/* ---------------- レシピ ---------------- */

export function blankRecipe(name = '新しいレシピ'): Recipe {
  return {
    id: newId(),
    name,
    description: '',
    base: 'python',
    python: '3.12',
    layout: 'app',
    template: 'vite-react-ts',
    manager: 'npm',
    packages: [],
    devPackages: [],
    files: [{ path: 'README.md', content: '# {{name}}\n' }],
    git: { init: true, firstCommit: true, remoteUrl: '' },
    devcontainer: false,
    commands: [],
    updatedAt: Date.now()
  }
}

export const RECIPE_TEMPLATES: { label: string; make: () => Recipe }[] = [
  {
    label: 'Python（uv）+ データ分析',
    make: () => ({
      ...blankRecipe('Python データ分析'),
      description: 'pandas・matplotlib 入り。uv で版を固定',
      packages: ['pandas', 'matplotlib'],
      devPackages: ['ruff', 'pytest']
    })
  },
  {
    label: 'Vite + React（TypeScript）',
    make: () => ({
      ...blankRecipe('Vite + React'),
      base: 'app',
      template: 'vite-react-ts',
      description: 'Web アプリの定番構成'
    })
  },
  {
    label: '空のフォルダ + git',
    make: () => ({
      ...blankRecipe('空のリポジトリ'),
      base: 'empty',
      description: 'README と .gitignore だけ'
    })
  }
]

/** レシピから「手動で実行する環境構築ワークフロー」を作る (push は承認のあと) */
export function workflowFromRecipe(r: Recipe): Workflow {
  const steps: Step[] = [
    { ...newStep('recipe'), recipeId: r.id } as Step,
    {
      ...newStep('notify'),
      title: '{{workflow}}',
      body: '{{project}} を作りました'
    } as Step
  ]
  if (r.git.init && r.git.remoteUrl.trim())
    steps.splice(
      1,
      0,
      { ...newStep('approve'), message: '{{project}} をリモートへ push してよいですか？' } as Step,
      newStep('gitPush')
    )
  return {
    ...blankWorkflow(`${r.name} で環境を作る`),
    trigger: {
      type: 'manual',
      inputs: [
        { key: 'name', label: 'プロジェクト名', kind: 'text', default: 'my-project' },
        { key: 'folder', label: '作る場所', kind: 'folder', default: '' }
      ]
    },
    steps
  }
}

/* ---------------- 確認 ---------------- */

/** 設定が足りないところ (key: 'trigger' / 'steps' / 手順の id) */
export function problemsOf(w: Workflow, state: WorkflowState | null): Map<string, string> {
  const p = new Map<string, string>()
  const t = w.trigger
  const hasFolder = (id?: string): boolean => !!id && !!state?.folders.some((f) => f.id === id)
  if (t.type === 'file' && !hasFolder(t.folderId)) p.set('trigger', '監視フォルダを選んでください')
  if (t.type === 'file' && !t.events.length) p.set('trigger', '変化の種類を 1 つ以上選んでください')
  if (t.type === 'manual' && t.inputs?.some((i) => !/^\w+$/.test(i.key)))
    p.set('trigger', '入力の名前は英数字にしてください')
  for (const s of allSteps(w.steps)) {
    if ((s.type === 'move' || s.type === 'copy') && !s.dest.trim() && !s.ask?.includes('dest'))
      p.set(s.id, `${STEP_INFO[s.type].label}先のフォルダを指定してください`)
    if (s.type === 'command' && !s.command.trim()) p.set(s.id, 'コマンドを入力してください')
    if ((s.type === 'filter' || s.type === 'if') && !s.cond.rules.length)
      p.set(s.id, '条件を追加してください')
    if (s.type === 'mkdir' && !s.name.trim() && !s.ask?.includes('name'))
      p.set(s.id, 'フォルダの名前を入力してください')
    if (s.type === 'aiFilter' && !s.query.trim() && !s.sample.trim() && !s.ask?.length)
      p.set(s.id, '探す内容か見本のファイルを指定してください')
    if (s.type === 'recipe' && !state?.recipes.some((r) => r.id === s.recipeId))
      p.set(s.id, 'レシピを選んでください')
    if (s.type === 'recipe' && (!s.parentDir.trim() || !s.name.trim()))
      p.set(s.id, '作る場所とプロジェクト名を指定してください')
    if (s.type === 'parallel' && s.lanes.filter((l) => l.length).length < 2)
      p.set(s.id, '2 つ以上のレーンに手順を入れてください')
  }
  if (!w.steps.length) p.set('steps', '手順を 1 つ以上追加してください')
  return p
}

export function flowLine(w: Workflow): string {
  return [
    TRIGGER_INFO[w.trigger.type].label,
    ...w.steps.map((s) =>
      s.type === 'parallel'
        ? `[${s.lanes.map((l) => l.map((x) => STEP_INFO[x.type].label).join('→') || '空').join(' | ')}]`
        : STEP_INFO[s.type].label
    )
  ].join(' → ')
}

/** 何をするワークフローか (読み込み時に見せる) */
export function permsOf(w: Workflow): string[] {
  return [
    ...new Set(
      allSteps(w.steps)
        .flatMap((s) => STEP_INFO[s.type].perm?.split('・') ?? [])
        .filter(Boolean)
    )
  ]
}

export function timeAgo(t: number): string {
  const s = Math.round((Date.now() - t) / 1000)
  if (s < 60) return 'たった今'
  if (s < 3600) return `${Math.floor(s / 60)} 分前`
  if (s < 86400) return `${Math.floor(s / 3600)} 時間前`
  return `${Math.floor(s / 86400)} 日前`
}

export const RUN_LABEL: Record<WorkflowRun['status'], string> = {
  running: '実行中',
  waiting: '待機中',
  ok: '成功',
  error: '失敗',
  skipped: '対象なし',
  stopped: '中止'
}

/** 手動で実行するときに入力を聞く必要があるか */
export const needsInputs = (w: Workflow): boolean =>
  w.trigger.type === 'manual' && !!w.trigger.inputs?.length
