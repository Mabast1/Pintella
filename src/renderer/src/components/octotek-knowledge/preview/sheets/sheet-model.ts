import { readCsv } from './csv'

export const MAX_ROWS = 50_000
export const MAX_COLUMNS = 500

export type CellStyle = {
  code: string
  dated: boolean
  bold: boolean
  italic: boolean
  underline: boolean
  strike: boolean
  size: number
  color: string | null
  fill: string | null
  align: 'left' | 'center' | 'right' | null
  valign: 'top' | 'center' | 'bottom'
  wrap: boolean
  indent: number
}

export type Cell = {
  /** The value as the knowledge service reads it, which passages quote. */
  raw: string
  /** The same value written as a date, for a cell formatted as one. */
  date?: string
  /** The value as the sheet shows it. */
  text: string
  align: 'left' | 'center' | 'right'
  red?: boolean
  style: CellStyle | null
}

export type SheetRow = {
  /** The row's own number in the sheet, from 1. */
  number: number
  height: number
  hidden: boolean
  cells: (Cell | undefined)[]
}

export type Merge = { top: number; bottom: number; left: number; right: number }

export type SheetNotice = 'rows_cut' | 'columns_cut' | 'hidden_rows' | 'hidden_columns' | 'drawings'

export type SheetData = {
  /** By row index; a gap is an empty row. */
  rows: (SheetRow | undefined)[]
  rowHeight: number
  /** Widths by column index; 0 is a hidden column. */
  widths: number[]
  merges: Merge[]
  frozenRows: number
  notices: SheetNotice[]
}

export const LINE = 17
export const MIN_ROW = 26
const CHARACTER = 6.8

export const textWidth = (text: string, size = 1): number => text.length * CHARACTER * size

/** How tall wrapped text needs its row to be, near enough without measuring every cell. */
export function wrappedHeight(text: string, width: number, size: number): number {
  const lines = text
    .split('\n')
    .reduce((sum, line) => sum + Math.max(1, Math.ceil(textWidth(line, size) / (width - 14))), 0)
  return lines * LINE * size + 8
}

const NUMBER = /^[-+]?[$€£¥]?\s?\d[\d.,\s]*%?$/

export function openCsv(bytes: Uint8Array): SheetData {
  const { rows: lines, cut } = readCsv(bytes, MAX_ROWS)
  const columns = lines.reduce((most, line) => Math.max(most, line.length), 0)
  const shown = Math.min(columns, MAX_COLUMNS)
  const widths = Array.from({ length: shown }, () => 64)
  const rows = lines.map((line, index): SheetRow => {
    const cells = line.slice(0, shown).map((raw, column): Cell | undefined => {
      if (raw === '') {
        return undefined
      }
      const longest = raw.split('\n').reduce((most, part) => Math.max(most, part.length), 0)
      const width = longest * CHARACTER * (index === 0 ? 1.08 : 1) + 22
      widths[column] = Math.max(widths[column], Math.min(320, width))
      return { raw, text: raw, align: NUMBER.test(raw.trim()) ? 'right' : 'left', style: null }
    })
    return { number: index + 1, height: MIN_ROW, hidden: false, cells }
  })
  const [header, first] = rows
  for (const [column, cell] of (header?.cells ?? []).entries()) {
    if (cell && first?.cells[column]?.align === 'right') {
      cell.align = 'right'
    }
  }
  return {
    rows,
    rowHeight: MIN_ROW,
    widths,
    merges: [],
    frozenRows: rows.length > 1 ? 1 : 0,
    notices: [
      ...(cut ? ['rows_cut' as const] : []),
      ...(columns > shown ? ['columns_cut' as const] : [])
    ]
  }
}
