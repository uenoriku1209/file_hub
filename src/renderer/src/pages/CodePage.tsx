import { useEffect, useState } from 'react'
import { FolderSearch, Code2, FileOutput, Boxes, ExternalLink } from 'lucide-react'
import type { FsEntry } from '../../../shared/types'
import type { ProjectInfo } from '../../../shared/devenv'
import { ProjectPanel } from '../components/ProjectPanel'
import { ActionHost } from '../components/ActionHost'
import { FileBrowser } from '../components/FileBrowser'
import {
  ARCHIVE_EXTS,
  AUDIO_EXTS,
  CODE_CATEGORIES,
  DECODED_IMAGE_EXTS,
  IMAGE_EXTS,
  VIDEO_EXTS,
  categoryOf,
  languageFor
} from '../lib/fileTypes'
import { RasterPreview } from '../previews/RasterPreview'
import { ArchivePreview } from '../previews/ArchivePreview'
import { PreviewShell } from '../previews/PreviewShell'
import { CodePreview } from '../previews/CodePreview'
import { GenericPreview, specialPreview } from '../previews/SmartPreview'
import { useToast } from '../lib/toast'
import { REVEAL_LABEL } from '../lib/platform'
import { errorMessage } from '../lib/format'
import type { BrowserState } from '../lib/browserState'
import type { ActionId } from '../lib/shortcuts'
import type { PaneLayout } from '../lib/layout'

interface Props {
  rootDir: string | null
  onPickRoot: () => void
  onChangeRoot: (dir: string) => void
  state: BrowserState
  active: boolean
  action: { id: ActionId; nonce: number } | null
  /** コマンド画面から送られた、ターミナルに入力する文字列 */
  terminalInject: { text: string; nonce: number } | null
  layout: PaneLayout
  onLayout: (l: PaneLayout) => void
}

function body(e: FsEntry): React.ReactNode {
  if (ARCHIVE_EXTS.includes(e.ext)) return null
  if (IMAGE_EXTS.includes(e.ext)) return <RasterPreview path={e.path} ext={e.ext} />
  const special = specialPreview(e)
  if (special) return special
  if (categoryOf(e.ext, CODE_CATEGORIES, e.name)?.id === 'other')
    return <GenericPreview entry={e} />
  return <CodePreview path={e.path} ext={e.ext} size={e.size} lang={languageFor(e.name, e.ext)} />
}

/** PDF にできる (文字のファイル) か */
const textLike = (e: FsEntry): boolean =>
  !ARCHIVE_EXTS.includes(e.ext) &&
  !DECODED_IMAGE_EXTS.includes(e.ext) &&
  !AUDIO_EXTS.includes(e.ext) &&
  !VIDEO_EXTS.includes(e.ext)

export function CodePage({
  rootDir,
  onPickRoot,
  onChangeRoot,
  state,
  active,
  action,
  terminalInject,
  layout,
  onLayout
}: Props): React.JSX.Element {
  const toast = useToast()
  const [visibleFiles, setVisibleFiles] = useState<FsEntry[]>([])
  const [selection, setSelection] = useState<FsEntry[]>([])
  const [pdfRequest, setPdfRequest] = useState<{ files: FsEntry[]; nonce: number } | null>(null)
  const [project, setProject] = useState<ProjectInfo | null>(null)

  // 開いているフォルダが uv / Node のプロジェクトなら、パッケージ管理のタブを出す
  const dir = state.currentDir
  useEffect(() => {
    let alive = true
    if (!dir) {
      setProject(null)
      return
    }
    window.api.devenv
      .info(dir)
      .then((info) => alive && setProject(info))
      .catch(() => alive && setProject(null))
    return () => {
      alive = false
    }
  }, [dir, state.refreshKey])

  const openCode = async (path: string): Promise<void> => {
    try {
      await window.api.openInVSCode(path, rootDir ?? undefined)
      toast('info', 'VS Code を起動しています…')
    } catch (e) {
      toast('error', errorMessage(e))
    }
  }

  return (
    <>
      <FileBrowser
        title="Code"
        rootDir={rootDir}
        onPickRoot={onPickRoot}
        onChangeRoot={onChangeRoot}
        categories={CODE_CATEGORIES}
        state={state}
        active={active}
        action={action}
        emptyIcon={<Code2 size={36} strokeWidth={1.3} />}
        onVisibleFilesChange={setVisibleFiles}
        onSelectionChange={setSelection}
        terminalInject={terminalInject}
        layout={layout}
        onLayout={onLayout}
        extraPanel={
          project && project.dir === dir
            ? {
                key: project.dir,
                label:
                  project.kind === 'uv'
                    ? 'パッケージ (uv)'
                    : `パッケージ (${project.manager ?? 'npm'})`,
                icon: <Boxes size={14} />,
                node: <ProjectPanel info={project} onChanged={state.refresh} />
              }
            : null
        }
        renderPreview={(e) => (
          <PreviewShell
            key={e.path}
            entry={e}
            category={categoryOf(e.ext, CODE_CATEGORIES, e.name)}
            actions={
              <>
                <button
                  className="btn-icon small ghost"
                  title={REVEAL_LABEL}
                  onClick={() => window.api.revealInFolder(e.path)}
                >
                  <FolderSearch size={15} />
                </button>
                {textLike(e) && (
                  <button
                    className="btn small"
                    onClick={() => setPdfRequest({ files: [e], nonce: Date.now() })}
                    title="PDF に変換"
                  >
                    <FileOutput size={14} /> PDF化
                  </button>
                )}
                {textLike(e) && !IMAGE_EXTS.includes(e.ext) ? (
                  <button className="btn small btn-primary" onClick={() => openCode(e.path)}>
                    <Code2 size={14} /> Code Edit
                  </button>
                ) : (
                  <button
                    className="btn small btn-primary"
                    onClick={() =>
                      window.api.openPath(e.path).catch((err) => toast('error', errorMessage(err)))
                    }
                    title="関連付けられたアプリで開く"
                  >
                    <ExternalLink size={14} /> アプリで開く
                  </button>
                )}
              </>
            }
          >
            {ARCHIVE_EXTS.includes(e.ext) ? (
              <ArchivePreview path={e.path} onExtracted={() => state.refresh()} />
            ) : (
              body(e)
            )}
          </PreviewShell>
        )}
      />
      <ActionHost
        action={action}
        rootDir={rootDir}
        state={state}
        selection={selection}
        visibleFiles={visibleFiles}
        pdfRequest={pdfRequest}
      />
    </>
  )
}
