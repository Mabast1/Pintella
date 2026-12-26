import { heldColor, officeColor, colorElement } from '../office-color'
import { flag, kid, num } from '../office-zip'
import { inheritedShapes, px, textStyleOf, type SlideContext } from './deck'
import { fillElement } from './slide-paint'

/** Where a shape's words take their looks from, nearest first. */
export type TextLayers = {
  lists: readonly (Element | null)[]
  /** The color a shape style gives its words; it sits between the shape's own list and the master's. */
  styleColor: string | null
  /** Set where a table style makes the words bold. */
  bold?: boolean
}

export function textLayers(shape: Element, body: Element, context: SlideContext): TextLayers {
  const inherited = inheritedShapes(shape, context)
  const style = kid(shape, 'style', 'fontRef')
  return {
    lists: [
      kid(body, 'lstStyle'),
      ...inherited.map((each) => kid(each, 'txBody', 'lstStyle')),
      kid(context.master?.root, 'txStyles', textStyleOf(shape, inherited)),
      kid(context.deck.pkg.xml('ppt/presentation.xml'), 'defaultTextStyle')
    ],
    styleColor: colorElement(style) ? heldColor(style, context.colors) : null
  }
}

/** The body settings (insets, anchoring, fit), nearest first. */
export const bodySettings = (shape: Element, body: Element, context: SlideContext) => [
  kid(body, 'bodyPr'),
  ...inheritedShapes(shape, context).map((each) => kid(each, 'txBody', 'bodyPr'))
]

export const firstNum = (from: readonly (Element | null)[], name: string): number | null => {
  for (const each of from) {
    const value = num(each, name)
    if (value !== null) {
      return value
    }
  }
  return null
}

export const firstAttr = (from: readonly (Element | null)[], name: string): string | null => {
  for (const each of from) {
    const value = each?.getAttribute(name)
    if (value) {
      return value
    }
  }
  return null
}

const firstFlag = (from: readonly (Element | null)[], name: string): boolean | null => {
  for (const each of from) {
    const value = flag(each, name)
    if (value !== null) {
      return value
    }
  }
  return null
}

const firstKid = (from: readonly (Element | null)[], ...names: string[]): Element | null => {
  for (const each of from) {
    for (const name of names) {
      const found = kid(each, name)
      if (found) {
        return found
      }
    }
  }
  return null
}

export type Bullet =
  | { kind: 'none' }
  | { kind: 'char'; char: string; font: string }
  | { kind: 'number'; type: string; start: number }

export type ParagraphStyle = {
  level: number
  align: React.CSSProperties['textAlign']
  marginLeft: number
  indent: number
  /** A share of the font size, or a fixed height in pixels. */
  line: { share: number } | { fixed: number }
  before: { share: number } | { fixed: number }
  after: { share: number } | { fixed: number }
  bullet: Bullet
  bulletColor: string | null
  bulletSize: number
  runs: readonly (Element | null)[]
}

const FONT_STANDS_IN: Record<string, string> = {
  calibri: 'Carlito, "Segoe UI", "Helvetica Neue"',
  'calibri light': 'Calibri, Carlito, "Segoe UI Light", "Helvetica Neue"',
  aptos: 'Calibri, Carlito, "Segoe UI", "Helvetica Neue"',
  'aptos display': 'Calibri, Carlito, "Segoe UI", "Helvetica Neue"',
  cambria: 'Caladea, Georgia, serif',
  consolas: 'Menlo, monospace',
  'courier new': 'Courier, monospace',
  georgia: 'serif',
  'times new roman': 'Times, serif'
}

export function fontStack(name: string, fonts: SlideContext['fonts']): string {
  const face = name.startsWith('+mj') ? fonts.major : name.startsWith('+mn') ? fonts.minor : name
  const safe = face.replace(/["\\;{}]/g, '')
  return `"${safe}", ${FONT_STANDS_IN[safe.toLowerCase()] ?? 'Arial, Helvetica'}, sans-serif`
}

// Symbol fonts keep pictures at letter positions; these are the ones decks use as bullets.
const SYMBOLS: Record<string, string> = {
  '§': '▪',
  q: '❑',
  v: '❖',
  Ø: '➢',
  ü: '✓',
  à: '→',
  l: '●',
  n: '■',
  '·': '•',
  o: 'o',
  '-': '-',
  u: '◆',
  w: '⬥'
}

function readBullet(chain: readonly (Element | null)[]): Bullet {
  const found = firstKid(chain, 'buNone', 'buChar', 'buAutoNum', 'buBlip')
  if (!found) {
    return { kind: 'none' }
  }
  switch (found.localName) {
    case 'buAutoNum':
      return {
        kind: 'number',
        type: found.getAttribute('type') ?? 'arabicPeriod',
        start: num(found, 'startAt') ?? 1
      }
    case 'buChar': {
      const char = found.getAttribute('char') ?? '•'
      const font = firstKid(chain, 'buFont')?.getAttribute('typeface') ?? ''
      const plain = char.codePointAt(0) ?? 0
      const code = plain >= 0xf000 && plain <= 0xf0ff ? String.fromCodePoint(plain - 0xf000) : char
      const symbol = /wingdings|symbol|webdings/i.test(font) || code !== char
      return {
        kind: 'char',
        char: symbol ? (SYMBOLS[code] ?? '•') : char,
        font: symbol ? '' : font
      }
    }
    case 'buBlip':
      return { kind: 'char', char: '•', font: '' }
    default:
      return { kind: 'none' }
  }
}

function spacing(
  chain: readonly (Element | null)[],
  name: string,
  fallback: number
): { share: number } | { fixed: number } {
  const found = firstKid(chain, name)
  const points = num(kid(found, 'spcPts'), 'val')
  const share = num(kid(found, 'spcPct'), 'val')
  return points !== null
    ? { fixed: (points / 100) * (96 / 72) }
    : { share: share === null ? fallback : share / 100_000 }
}

const ALIGN: Record<string, React.CSSProperties['textAlign']> = {
  l: 'left',
  ctr: 'center',
  r: 'right',
  just: 'justify',
  dist: 'justify'
}

export function paragraphStyle(
  paragraph: Element,
  layers: TextLayers,
  context: SlideContext
): ParagraphStyle {
  const own = kid(paragraph, 'pPr')
  const level = Math.min(8, Math.max(0, num(own, 'lvl') ?? 0))
  const levels = layers.lists.map((list) => kid(list, `lvl${level + 1}pPr`) ?? kid(list, 'defPPr'))
  const chain = [own, ...levels]
  return {
    level,
    align: ALIGN[firstAttr(chain, 'algn') ?? 'l'] ?? 'left',
    marginLeft: px(firstNum(chain, 'marL')),
    indent: px(firstNum(chain, 'indent')),
    line: spacing(chain, 'lnSpc', 1),
    before: spacing(chain, 'spcBef', 0),
    after: spacing(chain, 'spcAft', 0),
    bullet: readBullet(chain),
    bulletColor: heldColor(firstKid(chain, 'buClr'), context.colors),
    bulletSize: (num(firstKid(chain, 'buSzPct'), 'val') ?? 100_000) / 100_000,
    runs: levels.map((each) => kid(each, 'defRPr'))
  }
}

/** `ink` is the text's own color, which a link's color covers. */
export type RunStyle = { css: React.CSSProperties; size: number; ink: string }

/** `fit` is the share the whole box is shrunk to, applied through the `--fit` variable. */
export function runStyle(
  properties: Element | null,
  style: ParagraphStyle,
  layers: TextLayers,
  context: SlideContext
): RunStyle {
  const chain = [properties, ...style.runs]
  const size = ((firstNum(chain, 'sz') ?? 1800) / 100) * (96 / 72)
  const colorOf = (from: readonly (Element | null)[]): string | null => {
    for (const each of from) {
      const fill = fillElement(each)
      const color =
        fill?.localName === 'gradFill'
          ? officeColor(colorElement(kid(fill, 'gsLst', 'gs')), context.colors)
          : heldColor(fill, context.colors)
      if (color) {
        return color
      }
    }
    return null
  }
  const linked = kid(properties, 'hlinkClick') !== null
  const scheme = (name: string): string | null => {
    const hex = context.colors.theme.get(context.colors.map.get(name) ?? name)
    return hex ? `#${hex}` : null
  }
  const ink =
    colorOf(chain.slice(0, 2)) ??
    layers.styleColor ??
    colorOf(chain.slice(2)) ??
    scheme('tx1') ??
    '#000'
  const underline = firstAttr(chain, 'u')
  const strike = firstAttr(chain, 'strike')
  const lines = [
    linked || (underline !== null && underline !== 'none') ? 'underline' : '',
    strike !== null && strike !== 'noStrike' ? 'line-through' : ''
  ].filter(Boolean)
  const caps = firstAttr(chain, 'cap')
  const raised = firstNum(chain, 'baseline') ?? 0
  const spaced = firstNum(chain, 'spc')
  const small = raised === 0 ? 1 : 0.66
  return {
    size,
    ink,
    css: {
      backgroundColor: heldColor(firstKid([properties], 'highlight'), context.colors) ?? undefined,
      color: (linked ? scheme('hlink') : null) ?? ink,
      fontFamily: fontStack(
        firstKid(chain, 'latin')?.getAttribute('typeface') || '+mn-lt',
        context.fonts
      ),
      fontSize: `calc(${(size * small).toFixed(2)}px * var(--fit, 1))`,
      fontWeight: (firstFlag(chain, 'b') ?? layers.bold) ? 700 : 400,
      fontStyle: firstFlag(chain, 'i') ? 'italic' : undefined,
      textDecorationLine: lines.join(' ') || undefined,
      textTransform: caps === 'all' ? 'uppercase' : undefined,
      fontVariantCaps: caps === 'small' ? 'small-caps' : undefined,
      verticalAlign: raised > 0 ? 'super' : raised < 0 ? 'sub' : undefined,
      letterSpacing: spaced ? `${((spaced / 100) * 96) / 72}px` : undefined
    }
  }
}

const ROMAN: readonly [number, string][] = [
  [1000, 'm'],
  [900, 'cm'],
  [500, 'd'],
  [400, 'cd'],
  [100, 'c'],
  [90, 'xc'],
  [50, 'l'],
  [40, 'xl'],
  [10, 'x'],
  [9, 'ix'],
  [5, 'v'],
  [4, 'iv'],
  [1, 'i']
]

export function numberLabel(type: string, value: number): string {
  let text = String(value)
  if (type.startsWith('alpha')) {
    text = String.fromCharCode(97 + ((value - 1) % 26)).repeat(Math.floor((value - 1) / 26) + 1)
  } else if (type.startsWith('roman')) {
    let left = value
    text = ''
    for (const [size, letters] of ROMAN) {
      while (left >= size) {
        text += letters
        left -= size
      }
    }
  }
  if (/Uc/.test(type)) {
    text = text.toUpperCase()
  }
  return type.endsWith('ParenBoth')
    ? `(${text})`
    : type.endsWith('ParenR')
      ? `${text})`
      : type.endsWith('Period')
        ? `${text}.`
        : text
}
