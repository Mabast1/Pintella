import {
  flag,
  kid,
  kids,
  OfficeFileError,
  openOfficeFile,
  relId,
  type OfficePackage
} from '../office-zip'
import { formatNumber, generalNumber } from './number-format'
import {
  MAX_COLUMNS,
  MAX_ROWS,
  MIN_ROW,
  type Cell,
  type CellStyle,
  type Merge,
  type SheetData,
  type SheetNotice,
  type SheetRow
} from './sheet-model'
import { fitNumbers, neededHeight } from './row-sizes'
import { readStyles, workbookTheme } from './workbook-styles'

export type SheetRef = { name: string; part: string; page: number; hidden: boolean }

export type Workbook = {
  pkg: OfficePackage
  sheets: SheetRef[]
  /** Sheets that hold only a chart, which have no cells to show. */
  chartSheets: number
  styles: CellStyle[]
  strings: string[]
  date1904: boolean
}

const NAMED: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }

const decode = (text: string): string =>
  text
    .replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (whole, hex, dec, name) => {
      const code = hex ? Number.parseInt(hex, 16) : dec ? Number(dec) : 0
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : (NAMED[name] ?? whole)
    })
    .replace(/_x000D_/g, '')
    .replace(/\r\n?/g, '\n')

const runsText = (xml: string): string =>
  (xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').match(/<t\b[^>]*>[\s\S]*?<\/t>/g) ?? [])
    .map((run) => decode(run.replace(/<[^>]*>/g, '')))
    .join('')

/** Some programs write every tag with a prefix; the row reader below knows only the bare names. */
function bareXml(xml: string): string {
  const prefix = /<([\w-]+):(?:worksheet|sst)\b/.exec(xml.slice(0, 2000))?.[1]
  return prefix ? xml.replaceAll(`<${prefix}:`, '<').replaceAll(`</${prefix}:`, '</') : xml
}

export function openWorkbook(bytes: Uint8Array): Workbook {
  const pkg = openOfficeFile(bytes)
  const main = [...pkg.rels('').values()].find(({ type }) => type === 'officeDocument')
  const part = main && pkg.has(main.target) ? main.target : 'xl/workbook.xml'
  const root = pkg.xml(part)
  if (!root) {
    throw new OfficeFileError('unreadable_file')
  }
  const rels = pkg.rels(part)
  const target = (type: string): string =>
    [...rels.values()].find((rel) => rel.type === type)?.target ?? ''
  const sheets: SheetRef[] = []
  let chartSheets = 0
  for (const sheet of kids(kid(root, 'sheets'), 'sheet')) {
    const rel = rels.get(relId(sheet) ?? '')
    if (rel?.type === 'chartsheet') {
      chartSheets += 1
    }
    if (rel?.type !== 'worksheet' || !pkg.has(rel.target)) {
      continue
    }
    const page = sheets.length + 1
    sheets.push({
      name: sheet.getAttribute('name') ?? String(page),
      part: rel.target,
      page,
      hidden: ['hidden', 'veryHidden'].includes(sheet.getAttribute('state') ?? '')
    })
  }
  const strings = bareXml(pkg.text(target('sharedStrings'))).match(
    /<si\b[^>]*\/>|<si\b[\s\S]*?<\/si>/g
  )
  return {
    pkg,
    sheets,
    chartSheets,
    styles: readStyles(pkg.xml(target('styles')), workbookTheme(pkg, part)),
    strings: (strings ?? []).map(runsText),
    date1904: flag(kid(root, 'workbookPr'), 'date1904') ?? false
  }
}

/** A date the way the knowledge service writes it, so a passage can be found again. */
function serviceDate(serial: number): string {
  const date = new Date(Math.round((serial - 25569) * 86_400_000))
  if (Number.isNaN(date.getTime())) {
    return String(serial)
  }
  const iso = date.toISOString()
  return serial % 1 === 0 ? iso.slice(0, 10) : iso.slice(0, 16).replace('T', ' ')
}

export function columnIndex(reference: string): number {
  let index = 0
  for (const char of /^[A-Z]*/.exec(reference)?.[0] ?? '') {
    index = index * 26 + char.charCodeAt(0) - 64
  }
  return index - 1
}

const ATTRIBUTES = new Map<string, RegExp>()

function attribute(tag: string, name: string): string | undefined {
  let pattern = ATTRIBUTES.get(name)
  if (!pattern) {
    pattern = new RegExp(`\\s${name}="([^"]*)"`)
    ATTRIBUTES.set(name, pattern)
  }
  return pattern.exec(tag)?.[1]
}

function readCell(xml: string, book: Workbook): Cell | undefined {
  const open = xml.slice(0, xml.indexOf('>') + 1)
  const style = book.styles[Number(attribute(open, 's') ?? 0)] ?? null
  const type = attribute(open, 't')
  const value = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(xml)?.[1]
  const cell = (raw: string, text: string, align: Cell['align'], red?: boolean): Cell => ({
    raw,
    text,
    align: style?.align ?? align,
    red,
    style
  })
  if (type === 's' || type === 'inlineStr' || type === 'str') {
    const text =
      type === 's'
        ? (book.strings[Number(value)] ?? '')
        : type === 'str'
          ? decode(value ?? '')
          : runsText(xml)
    return text || style?.fill ? cell(text, text, 'left') : undefined
  }
  if (value === undefined) {
    return style?.fill ? cell('', '', 'left') : undefined
  }
  if (type === 'b') {
    const text = value === '1' ? 'TRUE' : 'FALSE'
    return cell(text, text, 'center')
  }
  const number = Number(value)
  if (type === 'e' || type === 'd' || value === '' || !Number.isFinite(number)) {
    return cell(decode(value), decode(value), type === 'e' ? 'center' : 'left')
  }
  const date = style?.dated ? serviceDate(number) : undefined
  // The service reads a date only when the cell leaves its type out.
  const raw = (type === undefined ? date : undefined) ?? value
  const shown = style
    ? formatNumber(number, style.code, book.date1904)
    : { text: generalNumber(number) }
  return { ...cell(raw, shown.text, 'right', shown.red), date }
}

function readMerges(xml: string): Merge[] {
  return (xml.match(/<mergeCell\b[^>]*>/g) ?? []).slice(0, 5000).flatMap((tag): Merge[] => {
    const found = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(attribute(tag, 'ref') ?? '')
    return found
      ? [
          {
            left: columnIndex(found[1]),
            top: Number(found[2]) - 1,
            right: Math.min(columnIndex(found[3]), MAX_COLUMNS - 1),
            bottom: Number(found[4]) - 1
          }
        ]
      : []
  })
}

function readWidths(xml: string, count: number): { widths: number[]; set: Set<number> } {
  const format = /<sheetFormatPr\b[^>]*>/.exec(xml)?.[0] ?? ''
  // The app's font runs a little wider than the one column widths are counted in.
  const pixels = (characters: number): number =>
    Math.min(700, Math.round((characters * 7 + 5) * 1.12))
  const usual = Number(attribute(format, 'defaultColWidth')) || 0
  const widths = Array.from({ length: count }, () => (usual ? pixels(usual) : 76))
  const set = new Set<number>()
  for (const col of /<cols>[\s\S]*?<\/cols>/.exec(xml)?.[0].match(/<col\b[^>]*>/g) ?? []) {
    const last = Math.min(count, Number(attribute(col, 'max') ?? 0))
    const width = Number(attribute(col, 'width') ?? 0)
    const hidden = ['1', 'true'].includes(attribute(col, 'hidden') ?? '')
    for (let column = Number(attribute(col, 'min') ?? 1) - 1; column < last; column += 1) {
      widths[column] = hidden ? 0 : width ? pixels(width) : widths[column]
      set.add(column)
    }
  }
  return { widths, set }
}

export function openSheet(book: Workbook, sheet: SheetRef): SheetData {
  const xml = bareXml(book.pkg.text(sheet.part))
  const notices: SheetNotice[] = []
  const rows: (SheetRow | undefined)[] = []
  const heights = new Map<SheetRow, number>()
  let columns = 0
  let next = 0
  let last = -1
  for (const [source] of xml.matchAll(/<row\b[^>]*\/>|<row\b[\s\S]*?<\/row>/g)) {
    const open = source.slice(0, source.indexOf('>') + 1)
    const index = Number(attribute(open, 'r') ?? next + 1) - 1
    if (index >= MAX_ROWS) {
      notices.push('rows_cut')
      break
    }
    next = index + 1
    const cells: (Cell | undefined)[] = []
    let at = 0
    for (const found of source.match(/<c\b[^>]*\/>|<c\b[\s\S]*?<\/c>/g) ?? []) {
      const reference = attribute(found.slice(0, found.indexOf('>') + 1), 'r')
      const column = reference ? columnIndex(reference) : at
      at = column + 1
      const cell = readCell(found, book)
      if (!cell) {
        continue
      }
      if (column >= MAX_COLUMNS) {
        if (cell.text && !notices.includes('columns_cut')) {
          notices.push('columns_cut')
        }
        continue
      }
      cells[column] = cell
      if (cell.text) {
        columns = Math.max(columns, column + 1)
        last = index
      }
    }
    const row = {
      number: index + 1,
      height: MIN_ROW,
      hidden: ['1', 'true'].includes(attribute(open, 'hidden') ?? ''),
      cells
    }
    const height = Number(attribute(open, 'ht') ?? 0) * (4 / 3)
    if (height > 0) {
      heights.set(row, height)
    }
    rows[index] = row
  }
  rows.length = last + 1
  const merges = readMerges(xml).filter(({ top, left }) => top <= last && left < MAX_COLUMNS)
  columns = merges.reduce((most, { right }) => Math.max(most, right + 1), columns)
  const { widths, set } = readWidths(xml, columns)
  fitNumbers(rows, widths)
  const merged = new Set(
    merges.filter(({ top, bottom }) => bottom > top).map(({ top, left }) => `${top}:${left}`)
  )
  for (const [index, row] of rows.entries()) {
    if (row) {
      row.height = Math.max(MIN_ROW, heights.get(row) ?? neededHeight(row, index, widths, merged))
    }
  }
  if (rows.some((row) => row?.hidden)) {
    notices.push('hidden_rows')
  }
  if (widths.some((width, column) => width === 0 && set.has(column))) {
    notices.push('hidden_columns')
  }
  if (/<(?:legacyDrawing|drawing)\b/.test(xml) && hasDrawings(book.pkg, sheet.part)) {
    notices.push('drawings')
  }
  const pane = /<pane\b[^>]*>/.exec(xml)?.[0] ?? ''
  const frozen = /state="frozen/.test(pane) ? Number(attribute(pane, 'ySplit') ?? 0) : 0
  return {
    rows,
    rowHeight: MIN_ROW,
    widths,
    merges,
    frozenRows: frozen <= 10 ? Math.min(frozen, rows.length) : 0,
    notices
  }
}

const hasDrawings = (pkg: OfficePackage, part: string): boolean =>
  [...pkg.rels(part).values()].some(({ type }) => type === 'drawing')
