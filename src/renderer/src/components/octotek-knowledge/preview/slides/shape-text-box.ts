import { kid } from '../office-zip'
import { guideValues } from './shape-guides'

/** How far a shape's words stay from its left, top, right and bottom edges. */
export type Insets = readonly [number, number, number, number]

const share = (w: number, h: number, l: number, t: number, r = l, b = t): Insets => [
  w * l,
  h * t,
  w * r,
  h * b
]
const same = (inset: number): Insets => [inset, inset, inset, inset]

type Adjust = (key: string, fallback: number) => number

function customInsets(custom: Element, w: number, h: number): Insets {
  const box = kid(custom, 'rect')
  const guides = guideValues([kid(custom, 'avLst'), kid(custom, 'gdLst')], w * 9525, h * 9525)
  const at = (name: string, fallback: number): number => {
    const raw = box?.getAttribute(name) ?? ''
    const value = raw !== '' && Number.isFinite(Number(raw)) ? Number(raw) : guides.get(raw)
    return value === undefined ? fallback : value / 9525
  }
  const insets: Insets = [at('l', 0), at('t', 0), w - at('r', w), h - at('b', h)]
  return insets[0] + insets[2] < w && insets[1] + insets[3] < h ? insets : same(0)
}

function plainInsets(name: string, w: number, h: number, adj: Adjust): Insets | null {
  const s = Math.min(w, h)
  switch (name) {
    case 'roundRect':
      return same(s * adj('adj', 16_667) * 0.29289)
    case 'wedgeRoundRectCallout':
    case 'flowChartAlternateProcess':
      return same(s * 0.0488)
    case 'round2SameRect': {
      const inset = s * adj('adj1', 16_667) * 0.29289
      return [inset, inset, inset, 0]
    }
    case 'octagon':
      return same((s * adj('adj', 29_289)) / 2)
    case 'ellipse':
    case 'donut':
    case 'flowChartConnector':
    case 'wedgeEllipseCallout':
      return share(w, h, 0.14645, 0.14645)
    case 'diamond':
    case 'flowChartDecision':
      return share(w, h, 0.25, 0.25)
    case 'triangle': {
      const left = (w * adj('adj', 50_000)) / 2
      return [left, h / 2, w / 2 - left, 0]
    }
    case 'flowChartExtract':
      return share(w, h, 0.25, 0.5, 0.25, 0)
    case 'flowChartMerge':
      return share(w, h, 0.25, 0, 0.25, 0.5)
    case 'rtTriangle':
      return share(w, h, 1 / 12, 7 / 12, 5 / 12, 1 / 12)
    case 'homePlate':
      return [0, 0, (s * adj('adj', 50_000)) / 2, 0]
    case 'chevron': {
      const notch = s * adj('adj', 50_000)
      return notch * 2 < w ? [notch, 0, notch, 0] : same(0)
    }
    case 'parallelogram': {
      const lean = s * adj('adj', 25_000)
      return [lean / 2, (h * lean) / (2 * w), lean / 2, (h * lean) / (2 * w)]
    }
    case 'trapezoid': {
      const lean = s * adj('adj', 25_000)
      return [lean * 0.67, (h * lean * 0.67) / w, lean * 0.67, 0]
    }
    case 'hexagon':
      return [s * adj('adj', 25_000) * 0.75, h * 0.12, s * adj('adj', 25_000) * 0.75, h * 0.12]
    default:
      return null
  }
}

function detailedInsets(name: string, w: number, h: number, adj: Adjust): Insets | null {
  const s = Math.min(w, h)
  // An arrow's words run along its shaft and into its head as far as the shaft's height fits.
  const side = (across: number): number => (across * (1 - adj('adj1', 50_000))) / 2
  const tip = s * adj('adj2', 50_000) * adj('adj1', 50_000)
  switch (name) {
    case 'flowChartInputOutput':
      return share(w, h, 0.2, 0)
    case 'flowChartPreparation':
      return share(w, h, 0.2, 0)
    case 'flowChartTerminator':
      return share(w, h, 0.047, 0.146)
    case 'flowChartDocument':
      return share(w, h, 0, 0, 0, 0.198)
    case 'pentagon':
      return share(w, h, 0.15, 0.23, 0.15, 0.03)
    case 'star5':
      return share(w, h, 0.309, 0.382, 0.309, 0.236)
    case 'star4':
    case 'star6':
    case 'star8':
      return share(w, h, 0.25, 0.25)
    case 'plus': {
      const arm = s * adj('adj', 25_000)
      return w > h ? [0, arm, 0, arm] : [arm, 0, arm, 0]
    }
    case 'heart':
      return share(w, h, 1 / 6, 0.25, 1 / 6, 1 / 3)
    case 'cloud':
    case 'cloudCallout':
      return share(w, h, 0.069, 0.0755, 0.209, 0.197)
    case 'can':
    case 'flowChartMagneticDisk': {
      const lid = Math.min((s * adj('adj', 25_000)) / 2, h / 2)
      return [0, lid * 2, 0, lid]
    }
    case 'rightArrow':
      return [0, side(h), tip, side(h)]
    case 'leftArrow':
      return [tip, side(h), 0, side(h)]
    case 'leftRightArrow':
      return [tip, side(h), tip, side(h)]
    case 'downArrow':
      return [side(w), 0, side(w), tip]
    case 'upArrow':
      return [side(w), tip, side(w), 0]
    case 'upDownArrow':
      return [side(w), tip, side(w), tip]
    case 'leftBrace':
      return [w * 0.646, 0, 0, 0]
    case 'rightBrace':
      return [0, 0, w * 0.646, 0]
    case 'leftBracket':
      return [w * 0.293, 0, 0, 0]
    case 'rightBracket':
      return [0, 0, w * 0.293, 0]
    default:
      return null
  }
}

/** Where words go in a shape whose outline leaves its corners empty. */
export function textInsets(spPr: Element | null, w: number, h: number): Insets {
  const custom = kid(spPr, 'custGeom')
  if (custom) {
    return customInsets(custom, w, h)
  }
  const preset = kid(spPr, 'prstGeom')
  const adjust = guideValues([kid(preset, 'avLst')], w * 9525, h * 9525)
  const adj: Adjust = (key, fallback) => (adjust.get(key) ?? fallback) / 100_000
  const name = preset?.getAttribute('prst') ?? ''
  return plainInsets(name, w, h, adj) ?? detailedInsets(name, w, h, adj) ?? same(0)
}
