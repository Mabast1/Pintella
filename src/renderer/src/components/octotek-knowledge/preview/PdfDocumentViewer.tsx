import 'pdfjs-dist/web/pdf_viewer.css'
import './knowledge-preview.css'
import { useCallback, useEffect, useRef, useState } from 'react'
import * as pdfjsLib from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { MoveHorizontal, Search, ZoomIn, ZoomOut } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { createPdfDocumentLoader } from '@/components/editor/pdf/pdf-document-loader'
import {
  applyPdfScalePreference,
  stepPdfScalePreference,
  type PdfScalePreference
} from '@/lib/editor/view-state/pdf-scale-preference'
import { createPdfViewerSession } from '@/components/editor/pdf/pdf-viewer-session'
import PdfFind from '@/components/editor/pdf/PdfFind'
import { usePdfViewerFindShortcut } from '@/components/editor/pdf/use-pdf-viewer-find-shortcut'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { focusViewer } from './focus-viewer'
import { useCitedPdfPassage } from './use-cited-pdf-passage'
import type { DocumentViewerProps } from './viewer-props'

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl

const SCALE_BOUNDS = { min: 0.25, max: 5, step: 1.25 }

export type PdfSession = ReturnType<typeof createPdfViewerSession>

function zoomPdf(
  { viewer }: PdfSession,
  direction: 'in' | 'out' | 'fit'
): PdfScalePreference | null {
  if (direction === 'fit') {
    applyPdfScalePreference(viewer, 'page-width', SCALE_BOUNDS)
    return 'page-width'
  }
  const next = stepPdfScalePreference(viewer.currentScale, direction, SCALE_BOUNDS)
  if (next === null) {
    return null
  }
  viewer.currentScale = next
  return next
}

export default function PdfDocumentViewer({
  bytes,
  passage,
  onMarked
}: Omit<DocumentViewerProps, 'onError'>): React.JSX.Element {
  const t = useTranslate()
  const rootRef = useRef<HTMLDivElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const viewerRef = useRef<HTMLDivElement>(null)
  const scaleRef = useRef<PdfScalePreference>('page-width')
  const [session, setSession] = useState<PdfSession | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [scale, setScale] = useState(1)
  const [page, setPage] = useState({ number: 1, total: 0 })
  const [findRequest, setFindRequest] = useState<number | null>(null)
  const keybindings = useAppStoreKey('keybindings')
  const openFind = useCallback(() => setFindRequest((request) => (request ?? 0) + 1), [])
  usePdfViewerFindShortcut({ rootRef, ownsCommands: true, keybindings, openFind })
  useCitedPdfPassage(session, containerRef, passage, onMarked)

  useEffect(() => {
    const container = containerRef.current
    const viewerDiv = viewerRef.current
    if (!container || !viewerDiv) {
      return
    }
    const loader = createPdfDocumentLoader({
      onError: setError,
      display: (doc) => {
        const opened = createPdfViewerSession({
          container,
          viewerDiv,
          doc,
          scrollCacheKey: null,
          formsEditable: false,
          getScalePreference: () => scaleRef.current,
          scaleBounds: SCALE_BOUNDS,
          onScaleChanging: setScale,
          onWheelZoom: (next) => {
            scaleRef.current = next
          }
        })
        setPage({ number: 1, total: doc.numPages })
        opened.eventBus.on('pagechanging', ({ pageNumber }: { pageNumber: number }) =>
          setPage({ number: pageNumber, total: doc.numPages })
        )
        setSession(opened)
        focusViewer(container)
        return () => {
          setSession(null)
          setFindRequest(null)
          opened.dispose()
        }
      }
    })
    loader.load({ bytes })
    return () => loader.dispose()
  }, [bytes])

  const zoom = (direction: 'in' | 'out' | 'fit'): void => {
    if (session) {
      scaleRef.current = zoomPdf(session, direction) ?? scaleRef.current
    }
  }

  return (
    <div
      ref={rootRef}
      data-knowledge-pdf
      data-knowledge-cited
      className="flex h-full min-h-0 flex-col"
    >
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <div data-knowledge-find>
          <PdfFind
            focusRequest={findRequest}
            eventBus={session?.eventBus ?? null}
            onClose={() => {
              session?.eventBus.dispatch('findbarclose', { source: null })
              setFindRequest(null)
              containerRef.current?.focus({ preventScroll: true })
            }}
          />
        </div>
        {/* pdf.js styles its own elements; the app's base styles would shift its text. */}
        <div style={{ all: 'revert' }}>
          <div
            ref={containerRef}
            tabIndex={0}
            style={{
              position: 'absolute',
              inset: 0,
              overflow: 'auto',
              background: 'var(--muted)'
            }}
            className="scrollbar-editor outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid"
          >
            <div ref={viewerRef} className="pdfViewer" />
          </div>
        </div>
        {error ? (
          <p
            role="alert"
            className="absolute inset-0 flex items-center justify-center bg-dialog-surface p-8 text-center text-sm text-muted-foreground"
          >
            {error}
          </p>
        ) : null}
      </div>
      {error ? null : (
        <div className="flex h-10 shrink-0 items-center gap-1 border-t border-border px-3 text-xs text-muted-foreground tabular-nums">
          <span className="me-auto ps-1">
            {page.total > 0
              ? t('octotek.knowledge.preview.page', 'Page {{number}} of {{total}}', page)
              : null}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon-toolbar"
            aria-label={t('octotek.knowledge.preview.find', 'Find in document')}
            title={t('octotek.knowledge.preview.find', 'Find in document')}
            onClick={openFind}
          >
            <Search className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-toolbar"
            aria-label={t('octotek.knowledge.preview.fitWidth', 'Fit to width')}
            title={t('octotek.knowledge.preview.fitWidth', 'Fit to width')}
            onClick={() => zoom('fit')}
          >
            <MoveHorizontal className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-toolbar"
            disabled={scale <= SCALE_BOUNDS.min}
            aria-label={t('octotek.knowledge.preview.zoomOut', 'Zoom out')}
            title={t('octotek.knowledge.preview.zoomOut', 'Zoom out')}
            onClick={() => zoom('out')}
          >
            <ZoomOut className="size-3.5" />
          </Button>
          <span className="w-10 text-center">{Math.round(scale * 100)}%</span>
          <Button
            type="button"
            variant="ghost"
            size="icon-toolbar"
            disabled={scale >= SCALE_BOUNDS.max}
            aria-label={t('octotek.knowledge.preview.zoomIn', 'Zoom in')}
            title={t('octotek.knowledge.preview.zoomIn', 'Zoom in')}
            onClick={() => zoom('in')}
          >
            <ZoomIn className="size-3.5" />
          </Button>
        </div>
      )}
    </div>
  )
}
