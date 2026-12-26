import { Component, Suspense, useCallback, useState } from 'react'
import { Download, FileWarning, FileX2, LoaderCircle } from 'lucide-react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { kbFileExtension } from '../../../../../shared/octotek/knowledge'
import type { KbPreview } from '../../../../../shared/octotek/knowledge-bridge'
import { KnowledgeMessage } from '../KnowledgeStates'
import { kbErrorText, kbReadFailureText } from '../knowledge-labels'
import type { KnowledgePreviewPassage } from './knowledge-preview-state'
import type { OfficeFileErrorCode } from './office-zip'
import type { DocumentViewerProps } from './viewer-props'

const PdfDocumentViewer = lazy(() => import('./PdfDocumentViewer'))
const WordViewer = lazy(() => import('./WordViewer'))
const SlidesViewer = lazy(() => import('./slides/SlidesViewer'))
const SheetsViewer = lazy(() => import('./sheets/SheetsViewer'))
const HtmlViewer = lazy(() => import('./HtmlViewer'))
const TextViewer = lazy(() => import('./TextViewer'))

export function PreviewLoading(): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      role="status"
      className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground"
    >
      <LoaderCircle aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
      {t('octotek.knowledge.preview.opening', 'Opening the document')}
    </div>
  )
}

function viewerFor(extension: string, props: DocumentViewerProps): React.ReactNode {
  switch (extension) {
    case 'pdf':
      return <PdfDocumentViewer {...props} />
    case 'docx':
      return <WordViewer {...props} />
    case 'pptx':
      return <SlidesViewer {...props} />
    case 'xlsx':
    case 'csv':
      return <SheetsViewer {...props} extension={extension} />
    case 'html':
    case 'htm':
      return <HtmlViewer {...props} />
    case 'md':
    case 'markdown':
      return <TextViewer {...props} markdown />
    case 'txt':
      return <TextViewer {...props} markdown={false} />
    default:
      return null
  }
}

/** A file no viewer expected must leave the panel standing, with the download at hand. */
class ViewerBoundary extends Component<
  { fallback: React.ReactNode; children: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  render(): React.ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

export function KnowledgePreviewBody({
  preview,
  passage,
  onMarked,
  onDownload
}: {
  preview: KbPreview
  passage: KnowledgePreviewPassage | null
  onMarked: (found: boolean) => void
  onDownload: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [failure, setFailure] = useState<OfficeFileErrorCode | null>(null)
  const onError = useCallback((code: OfficeFileErrorCode) => setFailure(code), [])
  const { item, bytes, refused } = preview
  const download = (
    <Button type="button" size="sm" onClick={onDownload}>
      <Download className="size-3.5" />
      {t('octotek.knowledge.action.download', 'Download')}
    </Button>
  )
  if (!bytes) {
    return (
      <KnowledgeMessage
        role="alert"
        icon={<FileWarning />}
        title={t('octotek.knowledge.preview.cannotShow', 'This document can’t be shown')}
      >
        {kbErrorText(refused ?? 'server_error', t)}
      </KnowledgeMessage>
    )
  }
  const cannotShow = (code: OfficeFileErrorCode): React.JSX.Element => (
    <KnowledgeMessage
      role="alert"
      icon={<FileWarning />}
      title={t('octotek.knowledge.preview.cannotShow', 'This document can’t be shown')}
      action={download}
    >
      {kbReadFailureText(code, t)}
    </KnowledgeMessage>
  )
  if (failure) {
    return cannotShow(failure)
  }
  const viewer = viewerFor(kbFileExtension(item.name) ?? '', { bytes, passage, onError, onMarked })
  return viewer ? (
    <ViewerBoundary fallback={cannotShow('unreadable_file')}>
      <Suspense fallback={<PreviewLoading />}>{viewer}</Suspense>
    </ViewerBoundary>
  ) : (
    <KnowledgeMessage
      icon={<FileX2 />}
      title={t('octotek.knowledge.preview.noViewer', 'No preview for this type of file')}
      action={download}
    >
      {t('octotek.knowledge.preview.noViewerBody', 'Download it to open it in another app.')}
    </KnowledgeMessage>
  )
}
