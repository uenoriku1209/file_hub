/**
 * 右下の丸ボタン (とショートカット) から開く機能の画面。Office / Code の両方で使う。
 * Git と一括整理はファイル一覧の中で開くので FileBrowser 側で扱う。
 */
import { useEffect, useState } from 'react'
import type { FsEntry } from '../../../shared/types'
import type { BrowserState } from '../lib/browserState'
import type { ActionId } from '../lib/shortcuts'
import { useToast } from '../lib/toast'
import { basename, parentDir } from '../lib/format'
import { NewFileModal } from './NewFileModal'
import { NewProjectModal } from './NewProjectModal'
import { PdfConvertModal, pdfConvertible } from './PdfConvertModal'
import { AiPanel } from './AiPanel'
import { QuickRun } from './QuickRun'
import { RunResultCard } from './WorkflowRunUI'
import type { WorkflowRun } from '../../../shared/workflow'

interface Props {
  action: { id: ActionId; nonce: number } | null
  rootDir: string | null
  state: BrowserState
  /** 選択中のもの */
  selection: FsEntry[]
  /** 一覧に表示中のファイル */
  visibleFiles: FsEntry[]
  /** 外から開くとき (プレビューの「PDF化」ボタンなど) */
  pdfRequest?: { files: FsEntry[]; nonce: number } | null
}

export function ActionHost({
  action,
  rootDir,
  state,
  selection,
  visibleFiles,
  pdfRequest
}: Props): React.JSX.Element | null {
  const toast = useToast()
  const [open, setOpen] = useState<ActionId | null>(null)
  const [pdfTargets, setPdfTargets] = useState<FsEntry[] | null>(null)
  /** 丸ボタンから実行したワークフローの結果 */
  const [flowResult, setFlowResult] = useState<WorkflowRun | null>(null)

  /** ファイルを File Hub の一覧で見せる (そのフォルダを開いて選ぶ) */
  const showFile = async (path: string): Promise<void> => {
    const d = parentDir(path)
    try {
      const f = (await window.api.listDir(d)).find(
        (x) => x.path.toLowerCase() === path.toLowerCase()
      )
      if (!f) throw new Error('見つかりません（移動・削除されたかもしれません）')
      state.setCurrentDir(d)
      state.setSelected(f)
    } catch (e) {
      toast('error', `${basename(path)}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  useEffect(() => {
    if (!action) return
    // ワークフローは、フォルダを開いていなくても選べる (ワークフローに設定したフォルダで動く)
    if (action.id === 'flow') {
      setOpen('flow')
      return
    }
    if (!rootDir) {
      toast('error', '先にフォルダを選択してください')
      return
    }
    if (action.id === 'pdf') {
      const fromSel = pdfConvertible(selection.filter((s) => !s.isDir))
      const targets = fromSel.length ? fromSel : pdfConvertible(visibleFiles)
      if (!targets.length) toast('info', 'PDF に変換できるファイルがありません')
      else setPdfTargets(targets)
    } else if (action.id === 'newFile' || action.id === 'project' || action.id === 'ai')
      setOpen(action.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [action])

  useEffect(() => {
    if (pdfRequest) setPdfTargets(pdfRequest.files)
  }, [pdfRequest])

  const dir = state.currentDir || rootDir || ''
  return (
    <>
      {open === 'flow' && (
        <QuickRun
          dir={state.currentDir}
          selection={selection}
          onClose={() => setOpen(null)}
          onFinished={(r) => {
            state.refresh()
            setFlowResult(r)
          }}
        />
      )}
      {flowResult && (
        <RunResultCard run={flowResult} onShow={showFile} onClose={() => setFlowResult(null)} />
      )}
      {pdfTargets && (
        <PdfConvertModal
          files={pdfTargets}
          onClose={() => setPdfTargets(null)}
          onFinished={state.refresh}
        />
      )}
      {open === 'newFile' && rootDir && (
        <NewFileModal
          dir={dir}
          onClose={() => setOpen(null)}
          onCreated={async (path, openAfter) => {
            setOpen(null)
            toast('success', `${basename(path)} を作成しました`)
            state.setCurrentDir(parentDir(path))
            state.refresh()
            try {
              const list = await window.api.listDir(parentDir(path))
              const created = list.find((x) => x.path === path)
              if (created) state.setSelected(created)
            } catch {
              /* noop */
            }
            if (openAfter) window.api.openPath(path).catch(() => {})
          }}
        />
      )}
      {open === 'project' && rootDir && (
        <NewProjectModal
          parentDir={dir}
          onClose={() => setOpen(null)}
          onCreated={state.refresh}
          onOpen={(d) => {
            state.setSelected(null)
            state.setCurrentDir(d)
          }}
        />
      )}
      {open === 'ai' && rootDir && (
        <AiPanel
          rootDir={rootDir}
          currentDir={dir}
          selection={selection.filter((s) => !s.isDir)}
          onClose={() => setOpen(null)}
          onOpenFile={async (path) => {
            setOpen(null)
            const d = parentDir(path)
            state.setCurrentDir(d)
            try {
              const list = await window.api.listDir(d)
              const f = list.find((x) => x.path === path)
              if (f) state.setSelected(f)
            } catch {
              /* noop */
            }
          }}
          onOpenDir={(d) => {
            setOpen(null)
            state.setSelected(null)
            state.setCurrentDir(d)
          }}
          onChanged={state.refresh}
        />
      )}
    </>
  )
}
