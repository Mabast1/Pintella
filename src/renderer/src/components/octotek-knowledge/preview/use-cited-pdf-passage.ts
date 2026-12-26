import { useEffect } from 'react'
import type { KnowledgePreviewPassage } from './knowledge-preview-state'
import type { PdfSession } from './PdfDocumentViewer'
import { paintCited, passageRanges, scrollToRange } from './passage-marks'

/** Goes to the page of a passage and marks its words, again after every redraw of the page. */
export function useCitedPdfPassage(
  session: PdfSession | null,
  containerRef: React.RefObject<HTMLElement | null>,
  passage: KnowledgePreviewPassage | null,
  onMarked: (found: boolean) => void
): void {
  const first = passage?.pageFrom ?? null
  const last = passage?.pageTo ?? first
  const content = passage?.content
  useEffect(() => {
    if (!session || first === null || last === null) {
      return
    }
    const { viewer, eventBus } = session
    const pages = new Map<number, Range[]>()
    let shown = false
    // A passage over several pages has only its own share on each of them.
    const leastCovered = last > first ? 0.1 : 0.4
    const mark = (page: number): void => {
      const text = viewer.getPageView(page - 1)?.textLayer?.div
      if (content === undefined || page < first || page > last || !text) {
        return
      }
      const ranges = passageRanges(text, content, leastCovered)
      pages.set(page, ranges)
      paintCited(window, [...pages.values()].flat())
      if (ranges[0] && !shown && containerRef.current) {
        shown = true
        scrollToRange(containerRef.current, ranges[0])
      }
      onMarked([...pages.values()].some((each) => each.length > 0))
    }
    const onTextLayer = ({ pageNumber }: { pageNumber: number }): void => mark(pageNumber)
    const go = (): void => {
      viewer.scrollPageIntoView({ pageNumber: Math.min(first, viewer.pagesCount) })
      for (let page = first; page <= last; page += 1) {
        mark(page)
      }
    }
    // Pages read later can be taller than the first one, which moves the page away again.
    const settle = (): void => {
      if (!shown) {
        go()
      }
    }
    eventBus.on('textlayerrendered', onTextLayer)
    eventBus.on('pagesinit', go)
    eventBus.on('pagesloaded', settle)
    if (viewer.pagesCount > 0) {
      go()
    }
    return () => {
      eventBus.off('textlayerrendered', onTextLayer)
      eventBus.off('pagesinit', go)
      eventBus.off('pagesloaded', settle)
      paintCited(window, [])
    }
  }, [session, containerRef, first, last, content, onMarked])
}
