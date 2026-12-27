import { useCallback, useRef } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { InertDocumentFrame } from './InertDocumentFrame'
import { withFontStandsIn } from './office-fonts'
import { officeErrorCode, openOfficeFile, OfficeFileError } from './office-zip'
import type { DocumentViewerProps } from './viewer-props'

const PAGE_CSS = (ground: string): string => `
html { background: ${ground}; }
body { margin: 0; }
.docx-wrapper { background: none !important; padding: 20px !important; width: max-content; min-width: 100%; box-sizing: border-box; }
.docx-wrapper > section.docx { box-shadow: 0 1px 3px rgb(0 0 0 / 0.18) !important; margin-bottom: 20px !important; border-radius: 2px; }
.docx-wrapper > section.docx:last-child { margin-bottom: 0 !important; }`

/** Word's list marks point into its own symbol fonts, which other computers draw as empty boxes. */
const SYMBOLS: Record<number, string> = {
  0xb7: '•',
  0xa7: '▪',
  0xa8: '◻',
  0x6e: '■',
  0x71: '❑',
  0x76: '❖',
  0xd8: '➢',
  0xe0: '→',
  0xfc: '✓'
}

function readableSymbols(styles: Element): void {
  for (const style of styles.querySelectorAll('style')) {
    style.textContent = style.textContent.replace(
      /[\uF000-\uF0FF]/g,
      (mark) => SYMBOLS[mark.charCodeAt(0) - 0xf000] ?? '•'
    )
  }
}

/** The drawing library gives the default style's text look to the paragraph alone, where the file's base font hides it. */
function applyDefaultStyle(styles: Element): void {
  for (const style of styles.querySelectorAll('style')) {
    style.textContent = style.textContent.replace(
      /\.docx p, (?=p\.docx_\S+ span\b)/g,
      '.docx p, .docx :where(p:not([class*="docx_"])) span, '
    )
  }
}

/** Word names its fonts bare, so a computer without them would fall back to a plain serif. */
function standInForFonts(styles: Element, holder: Element): void {
  for (const style of styles.querySelectorAll('style')) {
    // The file's own embedded fonts keep their names.
    if (!style.textContent.includes('@font-face')) {
      style.textContent = style.textContent.replace(
        /((?:font-family|--docx-\w+-font):\s*)([^;}]+)/g,
        (_all, property: string, list: string) => property + withFontStandsIn(list)
      )
    }
  }
  for (const element of holder.querySelectorAll<HTMLElement>('[style*="font-family"]')) {
    element.style.fontFamily = withFontStandsIn(element.style.fontFamily)
  }
}

/** Pages wider than the panel shrink to fit it; they never grow past their own size. */
function fitPages(document: Document): () => void {
  const view = document.defaultView
  const wrapper = document.querySelector<HTMLElement>('.docx-wrapper')
  if (!view || !wrapper) {
    return () => {}
  }
  const fit = (): void => {
    wrapper.style.zoom = '1'
    const page = Math.max(
      ...Array.from(wrapper.querySelectorAll('section.docx'), (each) => each.clientWidth),
      1
    )
    wrapper.style.zoom = `${Math.min(1, document.documentElement.clientWidth / (page + 40))}`
  }
  fit()
  view.addEventListener('resize', fit)
  return () => view.removeEventListener('resize', fit)
}

const loadDrawing = async () => import('docx-preview')

export default function WordViewer({
  bytes,
  passage,
  onError,
  onMarked
}: DocumentViewerProps): React.JSX.Element {
  const t = useTranslate()
  const groundRef = useRef<HTMLDivElement>(null)
  const fill = useCallback(
    async (document: Document, signal: AbortSignal) => {
      const file = openOfficeFile(bytes)
      if (!file.has('word/document.xml')) {
        throw new OfficeFileError('unreadable_file')
      }
      // The drawing library has no size limit of its own, so every part is unpacked within ours first.
      file.text('word/document.xml')
      for (const name of file.names) {
        file.bytes(name)
      }
      const { renderAsync } = await loadDrawing()
      if (signal.aborted) {
        return
      }
      const holder = document.createElement('div')
      const styles = document.createElement('div')
      await renderAsync(bytes, holder, styles, {
        // Addresses inside the file itself, which the frame's rules allow.
        useBase64URL: true,
        renderAltChunks: false,
        renderComments: false,
        ignoreLastRenderedPageBreak: false,
        experimental: true
      })
      if (signal.aborted) {
        return
      }
      readableSymbols(styles)
      applyDefaultStyle(styles)
      standInForFonts(styles, holder)
      const page = document.createElement('style')
      page.textContent = PAGE_CSS(
        groundRef.current ? getComputedStyle(groundRef.current).backgroundColor : 'transparent'
      )
      document.body.replaceChildren(styles, page, holder)
      return fitPages(document)
    },
    [bytes]
  )
  const onFailed = useCallback((error: unknown) => onError(officeErrorCode(error)), [onError])
  return (
    <div ref={groundRef} className="h-full bg-muted">
      <InertDocumentFrame
        title={t('octotek.knowledge.preview.document', 'Document')}
        fill={fill}
        passage={passage}
        onMarked={onMarked}
        onFailed={onFailed}
      />
    </div>
  )
}
