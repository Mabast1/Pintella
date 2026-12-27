import { kid } from '../office-zip'
import { arc, customPaths, type ShapePath } from './custom-geometry'
import { openPath, pie } from './line-geometry'
import { guideValues, type GuideValues } from './shape-guides'

const polygon = (points: readonly (readonly [number, number])[]): string =>
  `M${points.map(([x, y]) => `${x} ${y}`).join('L')}Z`

const ellipse = (w: number, h: number, inset = 0): string =>
  `M${inset} ${h / 2}${arc(w / 2 - inset, h / 2 - inset, w - inset, h / 2)}${arc(w / 2 - inset, h / 2 - inset, inset, h / 2)}Z`

/** A rectangle whose corners (clockwise from the top left) are rounded or cut by `r`. */
function corners(w: number, h: number, r: number, which: boolean[], cut = false): string {
  const [tl = 0, tr = 0, br = 0, bl = 0] = which.map((on) => (on ? Math.min(r, w / 2, h / 2) : 0))
  const to = (size: number, x: number, y: number): string =>
    size === 0 ? '' : cut ? `L${x} ${y}` : arc(size, size, x, y)
  return `M${tl} 0H${w - tr}${to(tr, w, tr)}V${h - br}${to(br, w - br, h)}H${bl}${to(bl, 0, h - bl)}V${tl}${to(tl, tl, 0)}Z`
}

function star(w: number, h: number, count: number, inner: number): string {
  return polygon(
    Array.from({ length: count * 2 }, (_, at) => {
      const reach = at % 2 === 0 ? 1 : inner
      const angle = (Math.PI * at) / count - Math.PI / 2
      return [(w / 2) * (1 + reach * Math.cos(angle)), (h / 2) * (1 + reach * Math.sin(angle))]
    })
  )
}

function arrow(w: number, h: number, shaft: number, head: number, both = false): string {
  const top = (h * (1 - shaft)) / 2
  const low = h - top
  return polygon([
    ...(both
      ? ([
          [0, h / 2],
          [head, 0],
          [head, top]
        ] as const)
      : ([[0, top]] as const)),
    [w - head, top],
    [w - head, 0],
    [w, h / 2],
    [w - head, h],
    [w - head, low],
    ...(both
      ? ([
          [head, low],
          [head, h]
        ] as const)
      : ([[0, low]] as const))
  ])
}

const swap = (path: string): string =>
  path.replace(/([\d.e-]+) ([\d.e-]+)/g, (_, x: string, y: string) => `${y} ${x}`)
const mirror = (path: string, w: number): string =>
  path.replace(/([\d.e-]+) ([\d.e-]+)/g, (_, x: string, y: string) => `${w - Number(x)} ${y}`)

type Point = readonly [number, number]

/** A box whose nearest side runs out to a point and back. */
function boxCallout(w: number, h: number, r: number, [x, y]: Point): string {
  const across = Math.abs(y - h / 2) / h >= Math.abs(x - w / 2) / w
  const length = across ? w : h
  const near = (across ? x < w / 2 : y < h / 2) ? length / 6 : (length * 7) / 12
  const far = near + length / 4
  const go = (to: string): string => `L${x} ${y}L${to}`
  const top = across && y < h / 2 ? `H${near}${go(`${far} 0`)}` : ''
  const right = !across && x > w / 2 ? `V${near}${go(`${w} ${far}`)}` : ''
  const low = across && y >= h / 2 ? `H${far}${go(`${near} ${h}`)}` : ''
  const left = !across && x <= w / 2 ? `V${far}${go(`0 ${near}`)}` : ''
  const turn = (ex: number, ey: number): string => (r > 0 ? arc(r, r, ex, ey) : '')
  return `M${r} 0${top}H${w - r}${turn(w, r)}${right}V${h - r}${turn(w - r, h)}${low}H${r}${turn(0, h - r)}${left}V${r}${turn(r, 0)}Z`
}

function roundCallout(w: number, h: number, [x, y]: Point): string {
  const angle = Math.atan2((y - h / 2) * w, (x - w / 2) * h)
  const at = (turn: number): string =>
    `${(w / 2) * (1 + Math.cos(angle + turn))} ${(h / 2) * (1 + Math.sin(angle + turn))}`
  return `M${x} ${y}L${at(0.19)}A${w / 2} ${h / 2} 0 1 1 ${at(-0.19)}Z`
}

function plainPath(name: string, w: number, h: number, adjust: GuideValues): string | null {
  const s = Math.min(w, h)
  const adj = (key: string, fallback: number): number => (adjust.get(key) ?? fallback) / 100_000
  switch (name) {
    case 'roundRect':
    case 'flowChartAlternateProcess':
      return corners(w, h, s * adj('adj', 16_667), [true, true, true, true])
    case 'flowChartTerminator':
      return corners(w, h, s / 2, [true, true, true, true])
    case 'round1Rect':
      return corners(w, h, s * adj('adj', 16_667), [false, true, false, false])
    case 'round2SameRect':
      return corners(w, h, s * adj('adj1', 16_667), [true, true, false, false])
    case 'round2DiagRect':
      return corners(w, h, s * adj('adj1', 16_667), [true, false, true, false])
    case 'snip1Rect':
      return corners(w, h, s * adj('adj', 16_667), [false, true, false, false], true)
    case 'snip2SameRect':
      return corners(w, h, s * adj('adj1', 16_667), [true, true, false, false], true)
    case 'snip2DiagRect':
      return corners(w, h, s * adj('adj2', 16_667), [false, true, false, true], true)
    case 'plaque':
    case 'octagon':
      return corners(
        w,
        h,
        s * adj('adj', name === 'octagon' ? 29_289 : 16_667),
        [true, true, true, true],
        true
      )
    case 'ellipse':
    case 'flowChartConnector':
      return ellipse(w, h)
    case 'donut':
      return `${ellipse(w, h)}${ellipse(w, h, s * adj('adj', 25_000))}`
    case 'triangle':
    case 'flowChartExtract':
      return polygon([
        [w * adj('adj', 50_000), 0],
        [w, h],
        [0, h]
      ])
    case 'flowChartMerge':
      return polygon([
        [0, 0],
        [w, 0],
        [w / 2, h]
      ])
    case 'rtTriangle':
      return polygon([
        [0, 0],
        [w, h],
        [0, h]
      ])
    case 'diamond':
    case 'flowChartDecision':
      return polygon([
        [w / 2, 0],
        [w, h / 2],
        [w / 2, h],
        [0, h / 2]
      ])
    case 'parallelogram':
    case 'flowChartInputOutput': {
      const lean = name === 'parallelogram' ? s * adj('adj', 25_000) : w / 5
      return polygon([
        [lean, 0],
        [w, 0],
        [w - lean, h],
        [0, h]
      ])
    }
    case 'trapezoid': {
      const lean = s * adj('adj', 25_000)
      return polygon([
        [lean, 0],
        [w - lean, 0],
        [w, h],
        [0, h]
      ])
    }
    case 'homePlate':
    case 'chevron': {
      const tip = s * adj('adj', 50_000)
      return polygon([
        [0, 0],
        [w - tip, 0],
        [w, h / 2],
        [w - tip, h],
        [0, h],
        ...(name === 'chevron' ? ([[tip, h / 2]] as const) : [])
      ])
    }
    case 'hexagon':
    case 'flowChartPreparation': {
      const lean = name === 'hexagon' ? s * adj('adj', 25_000) : w / 5
      return polygon([
        [lean, 0],
        [w - lean, 0],
        [w, h / 2],
        [w - lean, h],
        [lean, h],
        [0, h / 2]
      ])
    }
    default:
      return null
  }
}

function detailedPath(name: string, w: number, h: number, adjust: GuideValues): string | null {
  const s = Math.min(w, h)
  const adj = (key: string, fallback: number): number => (adjust.get(key) ?? fallback) / 100_000
  switch (name) {
    case 'pentagon':
      return star(w, h, 5, 0.809)
    case 'star4':
      return star(w, h, 4, adj('adj', 12_500) * 2)
    case 'star5':
      return star(w, h, 5, adj('adj', 19_098) * 2)
    case 'star6':
      return star(w, h, 6, adj('adj', 28_868) * 2)
    case 'star8':
      return star(w, h, 8, adj('adj', 37_500) * 2)
    case 'plus':
    case 'mathPlus': {
      const arm = s * (name === 'plus' ? adj('adj', 25_000) : 0.38)
      return polygon([
        [arm, 0],
        [w - arm, 0],
        [w - arm, arm],
        [w, arm],
        [w, h - arm],
        [w - arm, h - arm],
        [w - arm, h],
        [arm, h],
        [arm, h - arm],
        [0, h - arm],
        [0, arm],
        [arm, arm]
      ])
    }
    case 'rightArrow':
      return arrow(w, h, adj('adj1', 50_000), s * adj('adj2', 50_000))
    case 'leftArrow':
      return mirror(arrow(w, h, adj('adj1', 50_000), s * adj('adj2', 50_000)), w)
    case 'leftRightArrow':
      return arrow(w, h, adj('adj1', 50_000), s * adj('adj2', 50_000), true)
    case 'downArrow':
      return swap(arrow(h, w, adj('adj1', 50_000), s * adj('adj2', 50_000)))
    case 'upArrow':
      return swap(mirror(arrow(h, w, adj('adj1', 50_000), s * adj('adj2', 50_000)), h))
    case 'upDownArrow':
      return swap(arrow(h, w, adj('adj1', 50_000), s * adj('adj2', 50_000), true))
    case 'pie':
      return pie(w, h, adjust.get('adj1') ?? 0, adjust.get('adj2') ?? 16_200_000, null)
    case 'blockArc':
      return pie(
        w,
        h,
        adjust.get('adj1') ?? 10_800_000,
        adjust.get('adj2') ?? 0,
        1 - 2 * adj('adj3', 25_000)
      )
    case 'wedgeRectCallout':
    case 'wedgeRoundRectCallout':
    case 'wedgeEllipseCallout': {
      const tip = [w / 2 + w * adj('adj1', -20_833), h / 2 + h * adj('adj2', 62_500)] as const
      return name === 'wedgeEllipseCallout'
        ? roundCallout(w, h, tip)
        : boxCallout(w, h, name === 'wedgeRectCallout' ? 0 : s * adj('adj3', 16_667), tip)
    }
    case 'can':
    case 'flowChartMagneticDisk': {
      const lid = Math.min((s * adj('adj', 25_000)) / 2, h / 2)
      return `M0 ${lid}${arc(w / 2, lid, w, lid)}V${h - lid}${arc(w / 2, lid, 0, h - lid)}Z`
    }
    case 'flowChartDocument':
      return `M0 0H${w}V${h * 0.8}C${w / 2} ${h * 0.8} ${w / 2} ${h * 1.15} 0 ${h * 0.93}Z`
    case 'heart':
      return `M${w / 2} ${h / 4}C${w * 0.708} ${-h / 3} ${w * 1.52} ${h / 4} ${w / 2} ${h}C${-w * 0.52} ${h / 4} ${w * 0.29} ${-h / 3} ${w / 2} ${h / 4}Z`
    case 'cloud':
    case 'cloudCallout':
      return `M${w * 0.1} ${h * 0.4}C${w * 0.08} ${h * 0.1} ${w * 0.32} 0 ${w * 0.42} ${h * 0.12}C${w * 0.52} ${-h * 0.05} ${w * 0.75} ${-h * 0.02} ${w * 0.8} ${h * 0.16}C${w * 1.02} ${h * 0.2} ${w * 1.05} ${h * 0.55} ${w * 0.9} ${h * 0.62}C${w * 0.92} ${h * 0.9} ${w * 0.65} ${h * 0.98} ${w * 0.55} ${h * 0.87}C${w * 0.42} ${h * 1.06} ${w * 0.18} ${h} ${w * 0.17} ${h * 0.79}C${-w * 0.02} ${h * 0.78} ${-w * 0.05} ${h * 0.46} ${w * 0.1} ${h * 0.4}Z`
    default:
      return null
  }
}

/** The outline of a preset shape; a kind that is not known is drawn as its rectangle. */
const presetPath = (name: string, w: number, h: number, adjust: GuideValues): string =>
  plainPath(name, w, h, adjust) ??
  detailedPath(name, w, h, adjust) ??
  corners(w, h, 0, [false, false, false, false])

export function shapePaths(spPr: Element | null, w: number, h: number): ShapePath[] {
  const custom = kid(spPr, 'custGeom')
  if (custom) {
    return customPaths(custom, w, h)
  }
  const preset = kid(spPr, 'prstGeom')
  const name = preset?.getAttribute('prst') ?? 'rect'
  const adjust = guideValues([kid(preset, 'avLst')], w * 9525, h * 9525)
  const open = openPath(name, w, h, adjust)
  if (name === 'can' || name === 'flowChartMagneticDisk') {
    const lid = Math.min((Math.min(w, h) * (adjust.get('adj') ?? 25_000)) / 200_000, h / 2)
    const rim = `M0 ${lid}${arc(w / 2, lid, w, lid, 0, 0)}`
    return [
      { d: presetPath(name, w, h, adjust), filled: true, stroked: true },
      { d: rim, filled: false, stroked: true }
    ]
  }
  if (open !== null && /Brac(?:e|ket)$/.test(name)) {
    return [
      { d: `${open}Z`, filled: true, stroked: false },
      { d: open, filled: false, stroked: true }
    ]
  }
  return [{ d: open ?? presetPath(name, w, h, adjust), filled: open === null, stroked: true }]
}
