import { decodeText } from '../decode-text'

function separatorOf(text: string): string {
  const end = text.indexOf('\n')
  const line = (end === -1 ? text : text.slice(0, end)).replace(/"[^"]*"/g, '')
  const count = (mark: string): number => line.split(mark).length
  return [';', '\t', '|'].reduce((best, mark) => (count(mark) > count(best) ? mark : best), ',')
}

/** Every line of a CSV file as cells, blank lines kept so row numbers are the file's own. */
export function readCsv(bytes: Uint8Array, maxRows: number): { rows: string[][]; cut: boolean } {
  let text = decodeText(bytes)
  const named = /^sep=(.)\r?\n/i.exec(text)
  const separator = named?.[1] ?? separatorOf(text)
  text = named ? text.slice(named[0].length) : text
  const rows: string[][] = []
  let row: string[] = []
  let at = 0
  while (at < text.length) {
    if (rows.length >= maxRows) {
      return { rows, cut: true }
    }
    let cell = ''
    if (text[at] === '"') {
      at += 1
      for (;;) {
        const close = text.indexOf('"', at)
        cell += text.slice(at, close === -1 ? undefined : close)
        at = close === -1 ? text.length : close + 1
        if (text[at] !== '"') {
          break
        }
        cell += '"'
        at += 1
      }
    }
    const start = at
    while (at < text.length && text[at] !== separator && text[at] !== '\n' && text[at] !== '\r') {
      at += 1
    }
    row.push(cell + text.slice(start, at))
    if (text[at] === separator) {
      at += 1
      if (at === text.length) {
        row.push('')
      }
      continue
    }
    at += text[at] === '\r' && text[at + 1] === '\n' ? 2 : 1
    rows.push(row)
    row = []
  }
  if (row.length > 0) {
    rows.push(row)
  }
  return { rows, cut: false }
}
