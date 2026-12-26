import './knowledge-preview.css'
import { useEffect, useMemo, useRef } from 'react'
import { Info } from 'lucide-react'
import CommentMarkdown, {
  type CommentMarkdownExtension
} from '@/components/comment-markdown/CommentMarkdown'
import { useTranslate } from '@/i18n/use-translate'
import { decodeText } from './decode-text'
import { focusViewer } from './focus-viewer'
import { openDocumentLink } from './open-document-link'
import { paintCited, passageRanges, scrollToRange } from './passage-marks'
import type { DocumentViewerProps } from './viewer-props'

const MAX_MARKDOWN = 400_000
const MAX_TEXT = 1_500_000

/** A picture on the web would tell its host who reads the document, so only its words are shown. */
const NO_REMOTE_PICTURES: CommentMarkdownExtension = {
  remarkPlugins: [],
  sanitizeAttributes: {},
  components: {
    img: ({ alt }) => (alt ? <span className="text-muted-foreground">[{alt}]</span> : null)
  }
}

export default function TextViewer({
  bytes,
  markdown,
  passage,
  onMarked
}: Omit<DocumentViewerProps, 'onError'> & { markdown: boolean }): React.JSX.Element {
  const t = useTranslate()
  const scrollerRef = useRef<HTMLDivElement>(null)
  const textRef = useRef<HTMLDivElement>(null)
  const text = useMemo(() => decodeText(bytes).replace(/^\uFEFF/, ''), [bytes])
  const cut = text.length > MAX_TEXT
  const content = passage?.content

  useEffect(() => focusViewer(scrollerRef.current), [])

  useEffect(() => {
    if (!textRef.current || !scrollerRef.current || content === undefined) {
      return
    }
    const ranges = passageRanges(textRef.current, content)
    paintCited(window, ranges)
    if (ranges[0]) {
      scrollToRange(scrollerRef.current, ranges[0])
    }
    onMarked(ranges.length > 0)
    return () => paintCited(window, [])
  }, [text, content, onMarked])

  return (
    <div
      ref={scrollerRef}
      data-knowledge-cited
      tabIndex={0}
      className="scrollbar-editor h-full overflow-y-auto outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      {cut ? (
        <p className="flex items-center gap-2 border-b border-border px-8 py-2 text-xs text-muted-foreground">
          <Info aria-hidden className="size-3.5 shrink-0" />
          {t(
            'octotek.knowledge.preview.textCut',
            'Only the beginning is shown. Download the file to see the rest.'
          )}
        </p>
      ) : null}
      <div ref={textRef} className="mx-auto max-w-3xl px-8 py-8 select-text">
        {markdown && text.length <= MAX_MARKDOWN ? (
          <CommentMarkdown
            content={text}
            variant="document"
            math
            extension={NO_REMOTE_PICTURES}
            className="text-sm leading-6"
            onLinkClick={(event, href) => {
              event.preventDefault()
              if (href) {
                openDocumentLink(href)
              }
            }}
          />
        ) : (
          <div dir="auto" className="text-sm leading-6 break-words whitespace-pre-wrap">
            {cut ? text.slice(0, MAX_TEXT) : text}
          </div>
        )}
      </div>
    </div>
  )
}
