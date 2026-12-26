import type { SheetData, SheetRow } from './sheet-model'

/** One row as the knowledge service writes it into a passage. */
const serviceLine = (row: SheetRow, dates: boolean): string => {
  const values = Array.from(row.cells, (cell) =>
    ((dates ? cell?.date : undefined) ?? cell?.raw ?? '')
      .replace(/\s+/g, ' ')
      .replace(/\|/g, '/')
      .trim()
  )
  return values.some(Boolean) ? bare(values.join(' | ')) : ''
}

// Empty cells at a row's end depend on styling alone, so they never tell rows apart.
const bare = (line: string): string =>
  line
    .trim()
    .replace(/^\| ?/, '')
    .replace(/[\s|]+$/, '')

/** The rows, by index, that a passage was taken from. */
export function citedRows(data: SheetData, content: string | undefined): ReadonlySet<number> {
  const lines = (content ?? '')
    .split('\n')
    .filter((line) => line.trim().startsWith('|'))
    .map(bare)
    .filter(Boolean)
  if (lines.length === 0) {
    return new Set()
  }
  const wanted = new Set(lines)
  const long = lines.filter((line) => line.length > 40)
  const found: number[] = []
  let header: number | null = null
  for (const [index, row] of data.rows.entries()) {
    const line = row ? serviceLine(row, false) : ''
    if (!line) {
      continue
    }
    const dated = row?.cells.some((cell) => cell?.date) ? serviceLine(row, true) : line
    const cited =
      wanted.has(line) ||
      wanted.has(dated) ||
      (line.length > 80 && long.some((part) => line.includes(part) || dated.includes(part)))
    header ??= index
    if (cited) {
      found.push(index)
    }
  }
  // Every passage repeats the header row; it is the source only when nothing else is.
  const body = found.filter((index) => index !== header)
  return new Set(closest(body.length > 0 ? body : found, Math.max(1, lines.length - 1)))
}

/** Rows that read the same can stand all over a sheet; a passage is one stretch of it. */
function closest(rows: number[], count: number): number[] {
  if (rows.length <= count) {
    return rows
  }
  let best = 0
  for (let start = 0; start + count <= rows.length; start += 1) {
    if (rows[start + count - 1] - rows[start] < rows[best + count - 1] - rows[best]) {
      best = start
    }
  }
  return rows.slice(best, best + count)
}
