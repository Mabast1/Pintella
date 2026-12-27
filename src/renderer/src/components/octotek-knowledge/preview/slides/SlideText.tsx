import { useLayoutEffect, useRef } from 'react'
import { openDocumentLink } from '../open-document-link'
import { kid, kids, num, relId } from '../office-zip'
import { px, type SlideContext } from './deck'
import {
  bodySettings,
  firstAttr,
  firstNum,
  fontStack,
  numberLabel,
  paragraphStyle,
  runStyle,
  textLayers,
  type ParagraphStyle,
  type TextLayers
} from './text-style'

const SMALLEST_FIT = 0.4

function linkAddress(properties: Element | null, context: SlideContext): string | null {
  const relation = context.deck.pkg
    .rels(context.owner)
    .get(relId(kid(properties, 'hlinkClick')) ?? '')
  return relation?.external && /^https?:\/\//i.test(relation.target) ? relation.target : null
}

function Run({
  run,
  style,
  layers,
  context
}: {
  run: Element
  style: ParagraphStyle
  layers: TextLayers
  context: SlideContext
}): React.JSX.Element | null {
  if (run.localName === 'br') {
    return <br />
  }
  if (run.localName !== 'r' && run.localName !== 'fld') {
    return null
  }
  const properties = kid(run, 'rPr')
  const { css } = runStyle(properties, style, layers, context)
  const text =
    run.getAttribute('type') === 'slidenum'
      ? String(context.number)
      : (kid(run, 't')?.textContent ?? '')
  const address = linkAddress(properties, context)
  return address ? (
    <a
      href={address}
      title={address}
      style={css}
      onClick={(event) => {
        event.preventDefault()
        openDocumentLink(address)
      }}
    >
      {text}
    </a>
  ) : (
    <span style={css}>{text}</span>
  )
}

const measure = (value: { share: number } | { fixed: number }, size: number): string =>
  'fixed' in value ? `${value.fixed}px` : `calc(${value.share * size * 1.2}px * var(--fit, 1))`

export function SlideParagraphs({
  body,
  layers,
  context
}: {
  body: Element
  layers: TextLayers
  context: SlideContext
}): React.JSX.Element {
  const counters: number[] = []
  return (
    <>
      {kids(body, 'p').map((paragraph, index) => {
        const style = paragraphStyle(paragraph, layers, context)
        const runs = kids(paragraph).filter((run) => ['r', 'br', 'fld'].includes(run.localName))
        const first = runStyle(
          kid(runs[0] ?? null, 'rPr') ?? kid(paragraph, 'endParaRPr'),
          style,
          layers,
          context
        )
        const largest = Math.max(
          first.size,
          ...runs.map((run) => runStyle(kid(run, 'rPr'), style, layers, context).size)
        )
        counters.length = Math.min(counters.length, style.level + 1)
        const { bullet } = style
        let mark = ''
        if (bullet.kind === 'number' && runs.length > 0) {
          const next = (counters[style.level] ?? bullet.start - 1) + 1
          counters[style.level] = next
          mark = numberLabel(bullet.type, next)
        } else if (runs.length > 0) {
          counters.length = Math.min(counters.length, style.level)
          mark = bullet.kind === 'char' ? bullet.char : ''
        }
        return (
          <p
            // oxlint-disable-next-line react-doctor/no-array-index-as-key -- a paragraph has no name, and the file never changes while shown.
            key={index}
            style={{
              margin: 0,
              marginTop: index === 0 ? 0 : measure(style.before, largest / 1.2),
              marginBottom: measure(style.after, largest / 1.2),
              paddingLeft: Math.max(0, style.marginLeft),
              textIndent: style.indent,
              textAlign: style.align,
              lineHeight: 'fixed' in style.line ? `${style.line.fixed}px` : 1.2 * style.line.share,
              fontSize: first.css.fontSize
            }}
          >
            {mark ? (
              <span
                className="select-none"
                style={{
                  ...first.css,
                  fontFamily:
                    bullet.kind === 'char' && bullet.font
                      ? fontStack(bullet.font, context.fonts)
                      : first.css.fontFamily,
                  backgroundColor: undefined,
                  textDecorationLine: undefined,
                  fontWeight: bullet.kind === 'number' ? first.css.fontWeight : 400,
                  color: style.bulletColor ?? first.ink,
                  fontSize: `calc(${(first.size * style.bulletSize).toFixed(2)}px * var(--fit, 1))`,
                  display: 'inline-block',
                  textAlign: 'left',
                  textIndent: 0,
                  minWidth: style.indent < 0 ? -style.indent : '1em'
                }}
              >
                {mark}
              </span>
            ) : null}
            {runs.length === 0 ? <br /> : null}
            {runs.map((run, at) => (
              <Run key={at} run={run} style={style} layers={layers} context={context} />
            ))}
          </p>
        )
      })}
    </>
  )
}

const ANCHOR: Record<string, string> = { t: 'flex-start', ctr: 'center', b: 'flex-end' }

/** A shape's words inside its box: insets, anchoring, columns and shrink to fit. */
export function SlideText({
  shape,
  body,
  context
}: {
  shape: Element
  body: Element
  context: SlideContext
}): React.JSX.Element {
  const settings = bodySettings(shape, body, context)
  const boxRef = useRef<HTMLDivElement>(null)
  const textRef = useRef<HTMLDivElement>(null)
  const fits = settings.map((each) =>
    kids(each).find((child) => /^(noAutofit|normAutofit|spAutoFit)$/.test(child.localName))
  )
  const fit = fits.find(Boolean)
  const shrinks = fit?.localName === 'normAutofit'
  const scale = (num(fit, 'fontScale') ?? 100_000) / 100_000
  const inset = (name: string, fallback: number): number => px(firstNum(settings, name) ?? fallback)
  const wraps = firstAttr(settings, 'wrap') !== 'none'
  const turned = firstAttr(settings, 'vert')
  const columns = firstNum(settings, 'numCol') ?? 1

  // Fonts stand in for the deck's own, so text saved as fitting can still be too tall here.
  useLayoutEffect(() => {
    const box = boxRef.current
    const text = textRef.current
    if (!box || !text || !shrinks) {
      return
    }
    let share = scale
    box.style.setProperty('--fit', String(share))
    while (share > SMALLEST_FIT && text.scrollHeight > text.parentElement!.clientHeight + 1) {
      share -= 0.03
      box.style.setProperty('--fit', String(share))
    }
  }, [scale, shrinks])

  const paddingTop = inset('tIns', 45_720)
  const paddingBottom = inset('bIns', 45_720)
  const anchor = ANCHOR[firstAttr(settings, 'anchor') ?? 't'] ?? 'flex-start'
  const layers = textLayers(shape, body, context)
  const [first] = kids(body, 'p')
  const side = first ? paragraphStyle(first, layers, context).align : 'left'
  // Words that do not wrap may run past the box, on the side away from where they start.
  const place = side === 'center' ? 'center' : side === 'right' ? 'flex-end' : 'flex-start'
  return (
    <div
      ref={boxRef}
      className="absolute inset-0 cursor-text select-text"
      style={{
        padding: `${paddingTop}px ${inset('rIns', 91_440)}px ${paddingBottom}px ${inset('lIns', 91_440)}px`,
        writingMode:
          turned === 'vert' || turned === 'eaVert'
            ? 'vertical-rl'
            : turned === 'vert270'
              ? 'sideways-lr'
              : undefined
      }}
    >
      <div
        className="flex size-full flex-col"
        style={{ justifyContent: anchor, alignItems: wraps ? 'stretch' : place }}
      >
        <div
          ref={textRef}
          style={{
            minInlineSize: wraps ? undefined : '100%',
            whiteSpace: wraps ? 'pre-wrap' : 'pre',
            overflowWrap: 'break-word',
            columnCount: columns > 1 ? columns : undefined,
            columnGap: columns > 1 ? px(firstNum(settings, 'spcCol')) : undefined
          }}
        >
          <SlideParagraphs body={body} layers={layers} context={context} />
        </div>
      </div>
    </div>
  )
}
