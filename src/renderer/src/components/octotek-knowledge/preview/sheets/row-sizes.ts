import { LINE, textWidth, wrappedHeight, type SheetRow } from './sheet-model'

/** A number never spills into the next cell, so its column grows instead of hiding digits. */
export function fitNumbers(rows: (SheetRow | undefined)[], widths: number[]): void {
  for (const row of rows) {
    row?.cells.forEach((cell, column) => {
      if (cell?.align === 'right' && widths[column] > 0 && cell.text.length < 32) {
        const size = (cell.style?.size ?? 1) * (cell.style?.bold ? 1.06 : 1)
        widths[column] = Math.max(widths[column], textWidth(cell.text, size) + 16)
      }
    })
  }
}

export function neededHeight(
  row: SheetRow,
  index: number,
  widths: number[],
  merged: ReadonlySet<string>
): number {
  let height = 0
  row.cells.forEach((cell, column) => {
    if (cell?.text && !merged.has(`${index}:${column}`)) {
      const size = cell.style?.size ?? 1
      const wraps = cell.style?.wrap && widths[column] > 20
      height = Math.max(
        height,
        wraps ? wrappedHeight(cell.text, widths[column], size) : LINE * size + 9
      )
    }
  })
  return Math.min(400, height)
}
