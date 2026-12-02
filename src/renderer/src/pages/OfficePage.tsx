import { useState } from 'react'
import { Pencil, FolderSearch, FileText, FileOutput } from 'lucide-react'
import type { FsEntry } from '../../../shared/types'
import { FileBrowser } from '../components/FileBrowser'
import { pdfConvertible } from '../components/PdfConvertModal'
import { ActionHost } from '../components/ActionHost'
import { GenericPreview, specialPreview } from '../previews/SmartPreview'
import {
  ARCHIVE_EXTS,
  IMAGE_EXTS,
  OFFICE_CATEGORIES,
  categoryOf,
  editLabel
} from '../lib/fileTypes'
import { RasterPreview } from '../previews/RasterPreview'
import { ArchivePreview } from '../previews/ArchivePreview'
import { PreviewShell } from '../previews/PreviewShell'
import { PdfPreview } from '../previews/PdfPreview'
import {
  DocxPreview,
  XlsxPreview,
  CsvPreview,
  PptxPreview,
  TextPreview,
  Unsupported
} from '../previews/OfficePreviews'
import { useToast } from '../lib/toast'
import { REVEAL_LABEL } from '../lib/platform'
import { basename, errorMessage } from '../lib/format'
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
  const special = specialPreview(e)
  if (special) return special
  if (IMAGE_EXTS.includes(e.ext)) return <RasterPreview path={e.path} ext={e.ext} />
  switch (e.ext) {
    case 'pdf':
      return <PdfPreview path={e.path} />
    case 'docx':
    case 'docm':
      return <DocxPreview path={e.path} />
    case 'xlsx':
    case 'xlsm':
      return <XlsxPreview path={e.path} />
    case 'csv':
      return <CsvPreview path={e.path} name={e.name} />
    case 'pptx':
    case 'pptm':
      return <PptxPreview path={e.path} />
    case 'txt':
    case 'tsv':
      return <TextPreview path={e.path} />
    case 'doc':
    case 'xls':
    case 'ppt':
    case 'rtf':
    case 'odt':
    case 'ods':
    case 'odp':
      return <Unsupported ext={e.ext} />
    default:
      return <GenericPreview entry={e} />
  }
}

export function OfficePage({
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

  const edit = async (e: FsEntry): Promise<void> => {
    try {
      await window.api.openPath(e.path)
      toast('info', `${basename(e.path)} を開いています…`)
    } catch (err) {
      toast('error', `開けませんでした: ${errorMessage(err)}`)
    }
  }

  return (
    <>
      <FileBrowser
        title="Office"
        rootDir={rootDir}
        onPickRoot={onPickRoot}
        onChangeRoot={onChangeRoot}
        categories={OFFICE_CATEGORIES}
        state={state}
        active={active}
        action={action}
        emptyIcon={<FileText size={36} strokeWidth={1.3} />}
        onVisibleFilesChange={setVisibleFiles}
        onSelectionChange={setSelection}
        terminalInject={terminalInject}
        layout={layout}
        onLayout={onLayout}
        renderPreview={(e) => (
          <PreviewShell
            key={e.path}
            entry={e}
            category={categoryOf(e.ext, OFFICE_CATEGORIES, e.name)}
            actions={
              <>
                <button
                  className="btn-icon small ghost"
                  title={REVEAL_LABEL}
                  onClick={() => window.api.revealInFolder(e.path)}
                >
                  <FolderSearch size={15} />
                </button>
                {pdfConvertible([e]).length > 0 && (
                  <button
                    className="btn small"
                    onClick={() => setPdfRequest({ files: [e], nonce: Date.now() })}
                    title="PDF に変換"
                  >
                    <FileOutput size={14} /> PDF化
                  </button>
                )}
                <button className="btn small btn-primary" onClick={() => edit(e)}>
                  <Pencil size={14} /> {editLabel(e.ext)}
                </button>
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
