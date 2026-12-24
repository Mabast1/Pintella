import { decodeText } from './text'
import type { Block, Parsed } from './types'

/** Splits CSV text into rows of cells: quotes, doubled quotes and line breaks in cells. */
export function csvRows(text: string): string[][] {
  const firstLine = text.slice(0, text.indexOf('\n') === -1 ? undefined : text.indexOf('\n'))
  const count = (mark: string) => firstLine.split(mark).length
  const separator = count(';') > count(',') ? ';' : count('\t') > count(',') ? '\t' : ','
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        cell += '"'
        i += 1
      } else if (char === '"') {
        quoted = false
      } else {
        cell += char
      }
    } else if (char === '"' && cell === '') {
      quoted = true
    } else if (char === separator) {
      row.push(cell)
      cell = ''
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') {
        i += 1
      }
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else {
      cell += char
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter((cells) => cells.some((value) => value.trim() !== ''))
}

const ROWS_PER_BLOCK = 25

/**
 * A table as blocks of rows, each repeating the header, so a passage cut from the middle of a
 * long sheet still says what its columns are.
 */
export function tableBlocks(rows: string[][], page?: number): Block[] {
  if (rows.length === 0) {
    return []
  }
  const clean = (value: string) => value.replace(/\s+/g, ' ').replace(/\|/g, '/').trim()
  const line = (cells: string[]) => `| ${cells.map(clean).join(' | ')} |`
  const [header, ...body] = rows
  if (body.length === 0) {
    return [{ kind: 'table', text: line(header), page }]
  }
  const blocks: Block[] = []
  for (let start = 0; start < body.length; start += ROWS_PER_BLOCK) {
    const part = body.slice(start, start + ROWS_PER_BLOCK)
    blocks.push({ kind: 'table', text: [line(header), ...part.map(line)].join('\n'), page })
  }
  return blocks
}

export function readCsv(bytes: Uint8Array): Parsed {
  return { blocks: tableBlocks(csvRows(decodeText(bytes))), pages: null }
}
