import { useEffect, useRef, useState } from 'react'
import { focusViewer } from './focus-viewer'
import { closeKnowledgePreview, type KnowledgePreviewPassage } from './knowledge-preview-state'
import { openDocumentLink } from './open-document-link'
import { paintCited, passageRanges, scrollToRange } from './passage-marks'

const HEAD = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'">
<base target="_blank">
<style>::highlight(knowledge-cited) { background-color: rgb(245 158 11 / 0.38); }</style>`

/** By name, not class: a frame's nodes can be of the app's classes or of its own. */
const isLink = (node: EventTarget): node is HTMLAnchorElement =>
  'localName' in node && node.localName === 'a'

/** Links never load in the frame: one inside the document scrolls, a web address opens in the browser. */
function followLink(event: MouseEvent): void {
  const link = event.composedPath().find(isLink)
  if (!link) {
    return
  }
  event.preventDefault()
  const href = link.getAttribute('href') ?? ''
  if (href.startsWith('#')) {
    let name = href.slice(1)
    try {
      name = decodeURIComponent(name)
    } catch {
      // Not an encoded name; it is looked up as written.
    }
    const place = name ? link.ownerDocument.getElementById(name) : null
    place?.scrollIntoView({ block: 'start' })
  } else {
    openDocumentLink(href)
  }
}

/** A document someone wrote, drawn apart from the app: no scripts, no network, no way out of the frame. */
export function InertDocumentFrame({
  title,
  fill,
  passage,
  onMarked,
  onFailed
}: {
  title: string
  /** Puts the document in the frame; may return what to undo. */
  fill: (document: Document, signal: AbortSignal) => Promise<(() => void) | void>
  passage: KnowledgePreviewPassage | null
  onMarked: (found: boolean) => void
  onFailed: (error: unknown) => void
}): React.JSX.Element {
  const frameRef = useRef<HTMLIFrameElement>(null)
  const [loaded, setLoaded] = useState(0)
  const [filled, setFilled] = useState<Document | null>(null)

  useEffect(() => {
    const document = loaded > 0 ? frameRef.current?.contentDocument : null
    if (!document) {
      return
    }
    const abort = new AbortController()
    const { signal } = abort
    let undo: (() => void) | void
    document.addEventListener('click', followLink, { signal })
    document.addEventListener('auxclick', followLink, { signal })
    document.addEventListener('submit', (event) => event.preventDefault(), { signal })
    document.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape') {
          closeKnowledgePreview()
        }
      },
      { signal }
    )
    fill(document, signal).then(
      (cleanup) => {
        if (signal.aborted) {
          cleanup?.()
          return
        }
        undo = cleanup
        setFilled(document)
        focusViewer(frameRef.current)
      },
      (error: unknown) => {
        if (!signal.aborted) {
          onFailed(error)
        }
      }
    )
    return () => {
      abort.abort()
      undo?.()
      setFilled(null)
    }
  }, [loaded, fill, onFailed])

  const content = passage?.content
  useEffect(() => {
    const view = filled?.defaultView
    if (!filled || !view || content === undefined) {
      return
    }
    const ranges = passageRanges(filled.body, content)
    paintCited(view, ranges)
    if (ranges[0] && filled.scrollingElement) {
      scrollToRange(filled.scrollingElement, ranges[0])
    }
    onMarked(ranges.length > 0)
    return () => paintCited(view, [])
  }, [filled, content, onMarked])

  return (
    <iframe
      ref={frameRef}
      title={title}
      // SECURITY: never add allow-scripts; with allow-same-origin a document could reach the app.
      sandbox="allow-same-origin"
      referrerPolicy="no-referrer"
      srcDoc={HEAD}
      className="block size-full border-0"
      style={{ colorScheme: 'light' }}
      onLoad={() => setLoaded((count) => count + 1)}
    />
  )
}
