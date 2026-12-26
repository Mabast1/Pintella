import { colorElement, heldColor, type ColorSource } from '../office-color'
import { kid, kids, num, relId } from '../office-zip'
import { px, type SlideContext } from './deck'

export type GradientStop = { at: number; color: string }
export type Paint =
  | { kind: 'color'; color: string }
  | { kind: 'gradient'; stops: GradientStop[]; angle: number | null }
  | { kind: 'picture'; url: string; opacity: number; tile: boolean }

const FILLS = new Set(['noFill', 'solidFill', 'gradFill', 'blipFill', 'pattFill', 'grpFill'])

export const fillElement = (parent: Element | null | undefined): Element | null =>
  kids(parent).find((child) => FILLS.has(child.localName)) ?? null

/** A fill as something to draw; null for none, or for a kind that cannot be shown. */
export function readFill(
  fill: Element | null,
  context: SlideContext,
  colors: ColorSource = context.colors,
  groupFill: Paint | null = null
): Paint | null {
  if (!fill) {
    return null
  }
  switch (fill.localName) {
    case 'solidFill': {
      const color = heldColor(fill, colors)
      return color ? { kind: 'color', color } : null
    }
    case 'pattFill': {
      const front = heldColor(kid(fill, 'fgClr'), colors)
      const back = heldColor(kid(fill, 'bgClr'), colors)
      // A pattern reads as its two colors mixed; its dots and lines are too fine to matter here.
      const share = /^pct(\d+)$/.exec(fill.getAttribute('prst') ?? '')?.[1] ?? '15'
      const color =
        front && back ? `color-mix(in srgb, ${front} ${share}%, ${back})` : (back ?? front)
      return color ? { kind: 'color', color } : null
    }
    case 'grpFill':
      return groupFill
    case 'gradFill': {
      const stops = kids(kid(fill, 'gsLst'), 'gs')
        .map((stop) => ({ at: (num(stop, 'pos') ?? 0) / 100_000, color: heldColor(stop, colors) }))
        .filter((stop): stop is GradientStop => stop.color !== null)
        .sort((a, b) => a.at - b.at)
      if (stops.length === 0) {
        return null
      }
      const angle = kid(fill, 'path') ? null : (num(kid(fill, 'lin'), 'ang') ?? 0) / 60_000
      return { kind: 'gradient', stops, angle }
    }
    case 'blipFill': {
      const blip = kid(fill, 'blip')
      const url = blipUrl(blip, context)
      const alpha = num(kid(blip, 'alphaModFix'), 'amt')
      return url
        ? {
            kind: 'picture',
            url,
            opacity: alpha === null ? 1 : alpha / 100_000,
            tile: kid(fill, 'tile') !== null
          }
        : null
    }
    default:
      return null
  }
}

export function blipUrl(blip: Element | null, context: SlideContext): string | null {
  const relation = context.deck.pkg.rels(context.owner).get(relId(blip, 'embed') ?? '')
  return relation && !relation.external ? context.deck.picture(relation.target) : null
}

/** A theme style entry such as `fillRef idx=2`, with the shape's own color filled in. */
function themed(
  reference: Element | null,
  list: string,
  context: SlideContext
): { element: Element | null; colors: ColorSource } {
  const index = num(reference, 'idx') ?? 0
  const background = index > 1000
  const entries = kids(kid(context.styles, background ? 'bgFillStyleLst' : list))
  return {
    element: index === 0 ? null : (entries[(background ? index - 1000 : index) - 1] ?? null),
    colors: { ...context.colors, placeholder: colorElement(reference) }
  }
}

export function shapeFill(
  properties: readonly (Element | null)[],
  style: Element | null,
  context: SlideContext,
  groupFill: Paint | null
): Paint | null {
  for (const spPr of properties) {
    const own = fillElement(spPr)
    if (own) {
      return readFill(own, context, context.colors, groupFill)
    }
  }
  const { element, colors } = themed(kid(style, 'fillRef'), 'fillStyleLst', context)
  return readFill(element, context, colors)
}

export type LineEnd = 'arrow' | 'dot' | null

export type Stroke = {
  color: string
  width: number
  dash: string | null
  start: LineEnd
  end: LineEnd
}

const DASHES: Record<string, number[]> = {
  sysDot: [1, 1],
  dot: [1, 3],
  sysDash: [3, 1],
  dash: [4, 3],
  lgDash: [8, 3],
  dashDot: [4, 3, 1, 3],
  sysDashDot: [3, 1, 1, 1],
  lgDashDot: [8, 3, 1, 3],
  lgDashDotDot: [8, 3, 1, 3, 1, 3]
}

export function readStroke(
  lines: readonly (Element | null)[],
  style: Element | null,
  context: SlideContext
): Stroke | null {
  const { element: base, colors } = themed(kid(style, 'lnRef'), 'lnStyleLst', context)
  const all = [...lines, base].filter((line) => line !== null)
  const painted = all.find((line) => fillElement(line))
  const fill = fillElement(painted)
  if (!fill || fill.localName === 'noFill') {
    return null
  }
  const paint = readFill(fill, context, painted === base ? colors : context.colors)
  const color =
    paint?.kind === 'color'
      ? paint.color
      : paint?.kind === 'gradient'
        ? paint.stops[0]?.color
        : null
  if (!color) {
    return null
  }
  const width = Math.max(
    0.75,
    px(all.map((line) => num(line, 'w')).find((w) => w !== null) ?? 9525)
  )
  const dash =
    DASHES[
      all
        .map((line) => kid(line, 'prstDash'))
        .find(Boolean)
        ?.getAttribute('val') ?? ''
    ]
  const tip = (name: string): LineEnd => {
    const type = all
      .map((line) => kid(line, name))
      .find(Boolean)
      ?.getAttribute('type')
    return !type || type === 'none' ? null : type === 'oval' ? 'dot' : 'arrow'
  }
  return {
    color,
    width,
    dash: dash ? dash.map((part) => part * width).join(' ') : null,
    start: tip('headEnd'),
    end: tip('tailEnd')
  }
}

/** The shadow a shape throws, as a CSS filter. */
export function shapeShadow(
  properties: readonly (Element | null)[],
  style: Element | null,
  context: SlideContext
): string | undefined {
  const own = properties.map((spPr) => kid(spPr, 'effectLst')).find(Boolean)
  const { element, colors } = themed(kid(style, 'effectRef'), 'effectStyleLst', context)
  const shadow = kid(own ?? kid(element, 'effectLst'), 'outerShdw')
  const color = heldColor(shadow, own ? context.colors : colors)
  if (!color) {
    return undefined
  }
  const away = px(num(shadow, 'dist'))
  const angle = ((num(shadow, 'dir') ?? 0) / 60_000) * (Math.PI / 180)
  // CSS counts a blur from its middle, Office from its outer edge.
  const blur = px(num(shadow, 'blurRad')) / 2
  const [x, y] = [Math.cos(angle) * away, Math.sin(angle) * away]
  return `drop-shadow(${x.toFixed(2)}px ${y.toFixed(2)}px ${blur.toFixed(2)}px ${color})`
}

export function slideBackground(context: SlideContext): Paint | null {
  for (const part of [context.slide, context.layout, context.master]) {
    const background = kid(part?.root, 'cSld', 'bg')
    if (!part || !background) {
      continue
    }
    const at = { ...context, owner: part.name }
    const own = kid(background, 'bgPr')
    if (own) {
      return readFill(fillElement(own), at)
    }
    const reference = kid(background, 'bgRef')
    const { element, colors } = themed(reference, 'fillStyleLst', at)
    const paint = readFill(element, at, colors)
    const color = heldColor(reference, context.colors)
    return paint ?? (color ? { kind: 'color', color } : null)
  }
  return null
}

/** A fill as a CSS background, for the slide itself and for table cells. */
export function cssBackground(paint: Paint | null): React.CSSProperties {
  if (!paint) {
    return {}
  }
  if (paint.kind === 'color') {
    return { backgroundColor: paint.color }
  }
  if (paint.kind === 'picture') {
    return {
      backgroundImage: `url("${paint.url}")`,
      backgroundSize: paint.tile ? 'auto' : '100% 100%'
    }
  }
  const stops = paint.stops.map(({ at, color }) => `${color} ${at * 100}%`).join(', ')
  return {
    backgroundImage:
      paint.angle === null
        ? `radial-gradient(circle at center, ${stops})`
        : `linear-gradient(${paint.angle + 90}deg, ${stops})`
  }
}
