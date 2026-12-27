import { ChartColumn, Film, Image as ImageIcon, Shapes } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { flag, kid, kids, num, relId } from '../office-zip'
import { inheritedShapes, placeholderOf, px, type SlideContext } from './deck'
import { shapePaths } from './shape-geometry'
import { textInsets } from './shape-text-box'
import { blipUrl, fillElement, readFill, shapeFill, type Paint } from './slide-paint'
import { ShapeOutline, type Box } from './ShapeOutline'
import { SlideTable } from './SlideTable'
import { SlideText } from './SlideText'

/** Shapes and table rows a source came from. */
export type CitedParts = ReadonlySet<Element>

/** Where a group's own coordinates land on the slide. */
type Place = { x: number; y: number; sx: number; sy: number }

type Common = {
  context: SlideContext
  cited: CitedParts
  place: Place
  groupFill: Paint | null
  /** Set for layout and master shapes, whose empty placeholders are only hints for the author. */
  backdrop: boolean
}

const WHOLE_SLIDE: Place = { x: 0, y: 0, sx: 1, sy: 1 }
const MAX_DEPTH = 12

/** Drawable children; where a file offers a newer and an older form, the older one is drawn. */
export function drawables(tree: Element | null): Element[] {
  return kids(tree).flatMap((child) => {
    if (child.localName !== 'AlternateContent') {
      return [child]
    }
    const older = kids(kid(child, 'Fallback'))
    return older.length > 0 ? older : kids(kid(child, 'Choice'))
  })
}

function boxOf(xfrm: Element | null, place: Place): Box | null {
  const off = kid(xfrm, 'off')
  const ext = kid(xfrm, 'ext')
  return off && ext
    ? {
        x: place.x + px(num(off, 'x')) * place.sx,
        y: place.y + px(num(off, 'y')) * place.sy,
        w: px(num(ext, 'cx')) * place.sx,
        h: px(num(ext, 'cy')) * place.sy
      }
    : null
}

const turnOf = (xfrm: Element | null): number => (num(xfrm, 'rot') ?? 0) / 60_000

const boxStyle = (box: Box, turn = 0): React.CSSProperties => ({
  position: 'absolute',
  left: box.x,
  top: box.y,
  width: box.w,
  height: box.h,
  transform: turn ? `rotate(${turn}deg)` : undefined
})

const flipOf = (xfrm: Element | null): string | undefined => {
  const x = flag(xfrm, 'flipH') ? -1 : 1
  const y = flag(xfrm, 'flipV') ? -1 : 1
  return x === 1 && y === 1 ? undefined : `scale(${x}, ${y})`
}

const citedClass =
  'pointer-events-none absolute -inset-1 rounded-sm bg-annotation-highlight/15 ring-2 ring-annotation-highlight/70'

function TextShape({ shape, ...common }: Common & { shape: Element }): React.JSX.Element | null {
  const { context, cited, place, groupFill, backdrop } = common
  const holder = placeholderOf(shape)
  if (backdrop && holder) {
    return null
  }
  const body = kid(shape, 'txBody')
  const properties = [shape, ...inheritedShapes(shape, context)].map((each) => kid(each, 'spPr'))
  const xfrm = properties.map((each) => kid(each, 'xfrm')).find(Boolean) ?? null
  const box = boxOf(xfrm, place)
  if (!box) {
    return null
  }
  const style = kid(shape, 'style')
  const geometry = properties.find((each) => kid(each, 'prstGeom') || kid(each, 'custGeom')) ?? null
  const turn = turnOf(xfrm)
  // A diagram's drawing keeps its words in a box of their own.
  const words = boxOf(kid(shape, 'txXfrm'), place)
  const [left, top, right, bottom] = textInsets(geometry, box.w, box.h)
  return (
    <div style={boxStyle(box, turn)} data-cited={cited.has(shape) ? '' : undefined}>
      <ShapeOutline
        paths={shapePaths(geometry, box.w, box.h)}
        box={box}
        fill={shapeFill(properties, style, context, groupFill)}
        spPr={properties}
        style={style}
        context={context}
        flip={flipOf(xfrm)}
      />
      {cited.has(shape) ? <div className={citedClass} /> : null}
      {body ? (
        <div
          className="absolute"
          style={
            words
              ? { left: words.x - box.x, top: words.y - box.y, width: words.w, height: words.h }
              : {
                  left,
                  top,
                  right,
                  bottom,
                  transform: flag(xfrm, 'flipV') ? 'rotate(180deg)' : undefined
                }
          }
        >
          <SlideText shape={shape} body={body} context={context} />
        </div>
      ) : null}
    </div>
  )
}

function Missing({
  box,
  icon,
  children
}: {
  box: Box
  icon: React.ReactNode
  children: string
}): React.JSX.Element {
  return (
    <div
      style={{ ...boxStyle(box), fontSize: Math.max(12, Math.min(18, box.h / 8)) }}
      className="flex flex-col items-center justify-center gap-2 overflow-hidden rounded-sm border border-dashed border-media-paper-muted bg-media-paper/90 p-3 text-center font-sans text-media-paper-muted"
    >
      {icon}
      <span>{children}</span>
    </div>
  )
}

function Picture({ shape, ...common }: Common & { shape: Element }): React.JSX.Element | null {
  const t = useTranslate()
  const { context, place, backdrop } = common
  if (backdrop && placeholderOf(shape)) {
    return null
  }
  const properties = [shape, ...inheritedShapes(shape, context)].map((each) => kid(each, 'spPr'))
  const xfrm = properties.map((each) => kid(each, 'xfrm')).find(Boolean) ?? null
  const box = boxOf(xfrm, place)
  if (!box) {
    return null
  }
  const fill = kid(shape, 'blipFill')
  const url = blipUrl(kid(fill, 'blip'), context)
  const media = kid(shape, 'nvPicPr', 'nvPr')
  const plays = kids(media).some((each) => /^(video|audio)File$/.test(each.localName))
  if (!url) {
    return (
      <Missing box={box} icon={<ImageIcon className="size-6" />}>
        {t('octotek.knowledge.preview.slides.pictureMissing', 'This picture can’t be shown here')}
      </Missing>
    )
  }
  const crop = kid(fill, 'srcRect')
  const side = (name: string): number => (num(crop, name) ?? 0) / 100_000
  const [l, r, top, b] = [side('l'), side('r'), side('t'), side('b')]
  const alpha = num(kid(fill, 'blip', 'alphaModFix'), 'amt')
  const paths = shapePaths(properties[0] ?? null, box.w, box.h)
  const description = kid(shape, 'nvPicPr', 'cNvPr')?.getAttribute('descr') ?? ''
  return (
    <div style={boxStyle(box, turnOf(xfrm))}>
      <div
        className="absolute inset-0 overflow-hidden"
        style={{ clipPath: `path("${paths[0]?.d ?? ''}")`, transform: flipOf(xfrm) }}
      >
        <img
          src={url}
          alt={description}
          draggable={false}
          className="absolute max-w-none"
          style={{
            width: `${100 / Math.max(0.01, 1 - l - r)}%`,
            height: `${100 / Math.max(0.01, 1 - top - b)}%`,
            left: `${(-l / Math.max(0.01, 1 - l - r)) * 100}%`,
            top: `${(-top / Math.max(0.01, 1 - top - b)) * 100}%`,
            opacity: alpha === null ? undefined : alpha / 100_000
          }}
        />
      </div>
      <ShapeOutline
        paths={paths}
        box={box}
        fill={null}
        spPr={[properties[0] ?? null]}
        style={kid(shape, 'style')}
        context={context}
        flip={flipOf(xfrm)}
      />
      {plays ? (
        <span className="absolute bottom-2 left-2 flex items-center gap-1.5 rounded-sm bg-black/65 px-2 py-1 font-sans text-sm text-white">
          <Film className="size-4" />
          {t('octotek.knowledge.preview.slides.media', 'Plays in the original file')}
        </span>
      ) : null}
    </div>
  )
}

/** The picture-like drawing Office saves beside a SmartArt diagram. */
function diagramDrawing(
  frame: Element,
  context: SlideContext
): { tree: Element; part: string } | null {
  const rels = context.deck.pkg.rels(context.owner)
  const ids = kid(frame, 'graphic', 'graphicData', 'relIds')
  const data = rels.get(relId(ids, 'dm') ?? '')?.target
  const drawingId = data
    ? /relId="([^"]+)"/.exec(context.deck.pkg.text(data).split('dataModelExt').at(1) ?? '')?.[1]
    : undefined
  const drawings = [...rels.values()].filter((rel) => rel.type === 'diagramDrawing')
  const part =
    rels.get(drawingId ?? '')?.target ?? (drawings.length === 1 ? drawings[0]?.target : '')
  const tree = part ? kid(context.deck.pkg.xml(part), 'spTree') : null
  return tree && part ? { tree, part } : null
}

const chartTitle = (chart: Element | null): string =>
  Array.from(kid(chart, 'chart', 'title')?.getElementsByTagNameNS('*', 't') ?? [])
    .map((run) => run.textContent ?? '')
    .join('')

function Frame({
  shape,
  depth,
  ...common
}: Common & { shape: Element; depth: number }): React.JSX.Element | null {
  const t = useTranslate()
  const { context, place, cited } = common
  const box =
    boxOf(kid(shape, 'xfrm'), place) ??
    inheritedShapes(shape, context)
      .map((each) => boxOf(kid(each, 'spPr', 'xfrm'), place))
      .find(Boolean)
  const data = kid(shape, 'graphic', 'graphicData')
  if (!box || !data) {
    return null
  }
  const table = kid(data, 'tbl')
  if (table) {
    return (
      <div style={{ ...boxStyle(box), height: undefined }}>
        <SlideTable table={table} width={box.w} context={context} cited={cited} />
      </div>
    )
  }
  const uri = data.getAttribute('uri') ?? ''
  if (uri.endsWith('/diagram')) {
    const drawing = diagramDrawing(shape, context)
    if (drawing) {
      return (
        <ShapeTree
          tree={drawing.tree}
          {...common}
          context={{ ...context, owner: drawing.part }}
          place={{ x: box.x, y: box.y, sx: place.sx, sy: place.sy }}
          depth={depth + 1}
        />
      )
    }
  }
  const older =
    [...drawables(kid(data, 'oleObj')), ...drawables(data)].find(
      (each) => each.localName === 'pic'
    ) ?? drawables(data).flatMap((each) => kids(each, 'pic'))[0]
  if (older) {
    return <Picture shape={older} {...common} />
  }
  if (/chart/.test(uri)) {
    const part = context.deck.pkg.rels(context.owner).get(relId(kids(data)[0]) ?? '')?.target
    const title = part ? chartTitle(context.deck.pkg.xml(part)) : ''
    return (
      <Missing box={box} icon={<ChartColumn className="size-6" />}>
        {title
          ? t(
              'octotek.knowledge.preview.slides.chartNamed',
              'Chart: {{title}}. Download the file to see it.',
              { title }
            )
          : t('octotek.knowledge.preview.slides.chart', 'Chart. Download the file to see it.')}
      </Missing>
    )
  }
  return (
    <Missing box={box} icon={<Shapes className="size-6" />}>
      {t('octotek.knowledge.preview.slides.object', 'Download the file to see this part.')}
    </Missing>
  )
}

function Group({
  shape,
  depth,
  ...common
}: Common & { shape: Element; depth: number }): React.JSX.Element | null {
  const { context, place, groupFill } = common
  const spPr = kid(shape, 'grpSpPr')
  const xfrm = kid(spPr, 'xfrm')
  const box = boxOf(xfrm, place) ?? { x: place.x, y: place.y, w: 0, h: 0 }
  const from = kid(xfrm, 'chOff')
  const size = kid(xfrm, 'chExt')
  const sx = num(size, 'cx') ? box.w / px(num(size, 'cx')) : place.sx
  const sy = num(size, 'cy') ? box.h / px(num(size, 'cy')) : place.sy
  const fill = fillElement(spPr)
  return (
    <div style={boxStyle(box, turnOf(xfrm))}>
      <div className="absolute inset-0" style={{ transform: flipOf(xfrm) }}>
        <ShapeTree
          tree={shape}
          {...common}
          groupFill={fill ? readFill(fill, context, context.colors, groupFill) : groupFill}
          place={{ x: -px(num(from, 'x')) * sx, y: -px(num(from, 'y')) * sy, sx, sy }}
          depth={depth + 1}
        />
      </div>
    </div>
  )
}

function Drawable({
  shape,
  depth,
  ...common
}: Common & { shape: Element; depth: number }): React.JSX.Element | null {
  switch (shape.localName) {
    case 'sp':
    case 'cxnSp':
      return <TextShape shape={shape} {...common} />
    case 'pic':
      return <Picture shape={shape} {...common} />
    case 'graphicFrame':
      return <Frame shape={shape} depth={depth} {...common} />
    case 'grpSp':
      return <Group shape={shape} depth={depth} {...common} />
    default:
      return null
  }
}

export function ShapeTree({
  tree,
  depth = 0,
  className,
  ...rest
}: Partial<Common> & {
  tree: Element | null
  context: SlideContext
  cited: CitedParts
  depth?: number
  className?: string
}): React.JSX.Element | null {
  if (depth > MAX_DEPTH) {
    return null
  }
  const common: Common = { place: WHOLE_SLIDE, groupFill: null, backdrop: false, ...rest }
  return (
    <div className={cn('contents', className)}>
      {drawables(tree).map((shape, index) => {
        const about = kids(shape).find((child) => /^nv\w+Pr$/.test(child.localName))
        if (flag(kid(about, 'cNvPr'), 'hidden')) {
          return null
        }
        // oxlint-disable-next-line react-doctor/no-array-index-as-key -- shapes can share an id, and the file never changes while shown.
        return <Drawable key={index} shape={shape} depth={depth} {...common} />
      })}
    </div>
  )
}
