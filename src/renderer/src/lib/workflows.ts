/** ワークフロー画面で使う状態・ひな形 */
import { useEffect, useState } from 'react'
import {
  STEP_INFO,
  TRIGGER_INFO,
  type Step,
  type StepType,
  type Trigger,
  type TriggerType,
  type Workflow,
  type WorkflowRun,
  type WorkflowState
} from '../../../shared/workflow'

export const newId = (): string => Math.random().toString(36).slice(2, 10)

/** メインプロセスの状態 (監視フォルダ・ワークフロー・実行履歴) を受け取り続ける */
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
      return { type, mode: 'daily', minutes: 60, time: '23:00', folderId }
    case 'manual':
      return { type, folderId }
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
      trigger: { ...newTrigger('file'), kinds: ['word'], quietSec: 5, whenClosed: true } as Trigger,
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
    label: '毎晩 zip でバックアップ',
    desc: '決まった時刻にフォルダのファイルを zip にまとめる',
    make: () => ({
      ...blankWorkflow('毎晩 zip でバックアップ'),
      trigger: newTrigger('schedule'),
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

/** 設定が足りないところ */
export function problemsOf(w: Workflow, state: WorkflowState | null): Map<string, string> {
  const p = new Map<string, string>()
  const t = w.trigger
  const hasFolder = (id?: string): boolean => !!id && !!state?.folders.some((f) => f.id === id)
  if (t.type === 'file' && !hasFolder(t.folderId)) p.set('trigger', '監視フォルダを選んでください')
  if (t.type === 'file' && !t.events.length) p.set('trigger', '変化の種類を 1 つ以上選んでください')
  for (const s of w.steps) {
    if ((s.type === 'move' || s.type === 'copy') && !s.dest.trim())
      p.set(s.id, `${STEP_INFO[s.type].label}先のフォルダを指定してください`)
    if (s.type === 'command' && !s.command.trim()) p.set(s.id, 'コマンドを入力してください')
    if (s.type === 'filter' && !s.cond.rules.length) p.set(s.id, '条件を追加してください')
  }
  if (!w.steps.length) p.set('steps', '手順を 1 つ以上追加してください')
  return p
}

export function flowLine(w: Workflow): string {
  return [TRIGGER_INFO[w.trigger.type].label, ...w.steps.map((s) => STEP_INFO[s.type].label)].join(
    ' → '
  )
}

/** パーミッション (読み込んだワークフローが何をするか) */
export function permsOf(w: Workflow): string[] {
  return [...new Set(w.steps.map((s) => STEP_INFO[s.type].perm).filter(Boolean) as string[])]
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
  ok: '成功',
  error: '失敗',
  skipped: '対象なし'
}
