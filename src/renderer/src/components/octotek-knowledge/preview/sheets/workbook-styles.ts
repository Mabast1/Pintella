import { heldColor, themeColors, tintHex } from '../office-color'
import { flag, kid, kids, num, type OfficePackage } from '../office-zip'
import { formatCode } from './number-format'
import type { CellStyle } from './sheet-model'

const THEME_ORDER = [
  'lt1',
  'dk1',
  'lt2',
  'dk2',
  'accent1',
  'accent2',
  'accent3',
  'accent4',
  'accent5',
  'accent6',
  'hlink',
  'folHlink'
]

const DATE_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47])

// The first eight indexed colors repeat as 8 to 15; then come the old palette's own.
const INDEXED =
  '000000 ffffff ff0000 00ff00 0000ff ffff00 ff00ff 00ffff 800000 008000 000080 808000 800080 008080 c0c0c0 808080 9999ff 993366 ffffcc ccffff 660066 ff8080 0066cc ccccff 000080 ff00ff ffff00 00ffff 800080 800000 008080 0000ff 00ccff ccffff ccffcc ffff99 99ccff ff99cc cc99ff ffcc99 3366ff 33cccc 99cc00 ffcc00 ff9900 ff6600 666699 969696 003366 339966 003300 333300 993300 993366 333399 333333'.split(
    ' '
  )

export function workbookTheme(pkg: OfficePackage, workbookPart: string): string[] {
  const part = [...pkg.rels(workbookPart).values()].find(({ type }) => type === 'theme')
  const colors = themeColors(part ? pkg.xml(part.target) : null)
  return THEME_ORDER.map((slot) => colors.get(slot) ?? '')
}

function sheetColor(element: Element | null, theme: string[]): string | null {
  if (!element || flag(element, 'auto')) {
    return null
  }
  const indexed = num(element, 'indexed')
  const slot = num(element, 'theme')
  const hex =
    element.getAttribute('rgb')?.slice(-6) ??
    (slot !== null
      ? theme[slot]
      : indexed !== null
        ? INDEXED[indexed < 8 ? indexed : indexed - 8]
        : '')
  return hex ? tintHex(hex, num(element, 'tint') ?? 0) : null
}

function sheetFill(fill: Element | undefined, theme: string[]): string | null {
  const pattern = kid(fill, 'patternFill')
  if (pattern) {
    const type = pattern.getAttribute('patternType') ?? 'none'
    const front = sheetColor(kid(pattern, 'fgColor'), theme)
    return type === 'none'
      ? null
      : type === 'solid'
        ? front
        : (sheetColor(kid(pattern, 'bgColor'), theme) ?? front)
  }
  const stop = kid(fill, 'gradientFill', 'stop')
  return stop
    ? (sheetColor(kid(stop, 'color'), theme) ??
        heldColor(stop, { theme: new Map(), map: new Map() }))
    : null
}

const isOn = (font: Element | undefined, name: string): boolean => {
  const mark = kid(font, name)
  return mark !== null && !['0', 'false', 'none'].includes(mark.getAttribute('val') ?? '')
}

export function readStyles(root: Element | null, theme: string[]): CellStyle[] {
  const custom = new Map(
    kids(kid(root, 'numFmts'), 'numFmt').map((format) => [
      num(format, 'numFmtId') ?? -1,
      format.getAttribute('formatCode') ?? ''
    ])
  )
  const fonts = kids(kid(root, 'fonts'), 'font')
  const fills = kids(kid(root, 'fills'), 'fill').map((fill) => sheetFill(fill, theme))
  const usual = num(kid(fonts[0], 'sz'), 'val') ?? 11
  return kids(kid(root, 'cellXfs'), 'xf').map((xf): CellStyle => {
    const id = num(xf, 'numFmtId') ?? 0
    const code = formatCode(id, custom)
    const font = fonts[num(xf, 'fontId') ?? 0]
    const alignment = kid(xf, 'alignment')
    const horizontal = alignment?.getAttribute('horizontal') ?? ''
    const vertical = alignment?.getAttribute('vertical')
    return {
      code,
      dated:
        DATE_IDS.has(id) ||
        (custom.has(id) && /[ymd]/i.test(code.replace(/\[[^\]]*\]|"[^"]*"/g, ''))),
      bold: isOn(font, 'b'),
      italic: isOn(font, 'i'),
      underline: isOn(font, 'u'),
      strike: isOn(font, 'strike'),
      size: Math.min(2.2, Math.max(0.8, (num(kid(font, 'sz'), 'val') ?? usual) / usual)),
      color: sheetColor(kid(font, 'color'), theme),
      fill: fills[num(xf, 'fillId') ?? 0] ?? null,
      align: horizontal.startsWith('center')
        ? 'center'
        : horizontal === 'right' || horizontal === 'left'
          ? horizontal
          : null,
      valign: vertical === 'top' || vertical === 'center' ? vertical : 'bottom',
      wrap: flag(alignment, 'wrapText') ?? false,
      indent: num(alignment, 'indent') ?? 0
    }
  })
}
