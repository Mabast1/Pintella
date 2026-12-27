import { useCallback } from 'react'
import DOMPurify from 'dompurify'
import { useTranslate } from '@/i18n/use-translate'
import { decodeText } from './decode-text'
import { InertDocumentFrame } from './InertDocumentFrame'
import type { DocumentViewerProps } from './viewer-props'

const BASE_CSS = 'html { background: #fff; } body { margin: 24px; font-family: sans-serif; }'

/** Pictures from the web are never fetched; their words stand in, without a broken-picture mark. */
function dropWebPictures(body: Element): void {
  for (const source of body.querySelectorAll('picture source')) {
    source.remove()
  }
  for (const image of body.querySelectorAll('img')) {
    image.removeAttribute('srcset')
    if (!/^data:/i.test(image.getAttribute('src') ?? '')) {
      image.replaceWith(image.getAttribute('alt') ?? '')
    }
  }
}

export default function HtmlViewer({
  bytes,
  passage,
  onError,
  onMarked
}: DocumentViewerProps): React.JSX.Element {
  const t = useTranslate()
  const fill = useCallback(
    async (document: Document) => {
      const clean = DOMPurify.sanitize(decodeText(bytes), {
        WHOLE_DOCUMENT: true,
        RETURN_DOM: true,
        FORBID_TAGS: ['meta', 'link', 'base', 'iframe', 'object', 'embed'],
        USE_PROFILES: { html: true, svg: true, svgFilters: true }
      })
      const base = document.createElement('style')
      base.textContent = BASE_CSS
      document.head.append(
        base,
        ...Array.from(clean?.querySelectorAll('head style') ?? [], (style) =>
          document.importNode(style, true)
        )
      )
      const body = clean?.querySelector('body')
      if (body) {
        dropWebPictures(body)
        document.body.replaceWith(document.importNode(body, true))
      }
    },
    [bytes]
  )
  const onFailed = useCallback(() => onError('unreadable_file'), [onError])
  return (
    <InertDocumentFrame
      title={t('octotek.knowledge.preview.webPage', 'Web page')}
      fill={fill}
      passage={passage}
      onMarked={onMarked}
      onFailed={onFailed}
    />
  )
}
