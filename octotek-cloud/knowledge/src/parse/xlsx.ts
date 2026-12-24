import { tableBlocks } from './csv'
import { ParseError, type Block, type Parsed } from './types'
import { decodeXml, openZip, xmlText } from './zip'

const MAX_ROWS_PER_SHEET = 20_000
const DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47])

function sharedStrings(xml: string): string[] {
  return (xml.match(/<si\b[\s\S]*?<\/si>|<si\/>/g) ?? []).map((item) =>
    // Phonetic guides (rPh) repeat the text in another script; leave them out.
    (item.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').match(/<t\b[^>]*>([\s\S]*?)<\/t>/g) ?? [])
      .map((run) => decodeXml(run.replace(/<[^>]*>/g, '')))
      .join('')
  )
}

/** Which cell styles show a number as a date. */
function dateStyles(stylesXml: string): Set<number> {
  const custom = new Set<number>()
  for (const format of stylesXml.match(/<numFmt\b[^>]*>/g) ?? []) {
    const id = Number(/numFmtId="(\d+)"/.exec(format)?.[1])
    const code = (/formatCode="([^"]*)"/.exec(format)?.[1] ?? '').replace(/\[[^\]]*\]|"[^"]*"/g, '')
    if (/[ymd]/i.test(code)) {
      custom.add(id)
    }
  }
  const styles = new Set<number>()
  const xfs = /<cellXfs\b[\s\S]*?<\/cellXfs>/.exec(stylesXml)?.[0] ?? ''
  ;(xfs.match(/<xf\b[^>]*>/g) ?? []).forEach((xf, index) => {
    const id = Number(/numFmtId="(\d+)"/.exec(xf)?.[1] ?? 0)
    if (DATE_FORMATS.has(id) || custom.has(id)) {
      styles.add(index)
    }
  })
  return styles
}

function serialToDate(serial: number): string {
  const ms = Math.round((serial - 25569) * 86_400_000)
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) {
    return String(serial)
  }
  const iso = date.toISOString()
  return serial % 1 === 0 ? iso.slice(0, 10) : iso.slice(0, 16).replace('T', ' ')
}

function columnIndex(reference: string): number {
  let index = 0
  for (const char of reference) {
    const code = char.charCodeAt(0)
    if (code < 65 || code > 90) {
      break
    }
    index = index * 26 + (code - 64)
  }
  return index - 1
}

function sheetRows(xml: string, strings: string[], dates: Set<number>): string[][] {
  const rows: string[][] = []
  for (const row of xml.match(/<row\b[\s\S]*?<\/row>/g) ?? []) {
    if (rows.length >= MAX_ROWS_PER_SHEET) {
      break
    }
    const cells: string[] = []
    for (const cell of row.match(/<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g) ?? []) {
      const open = /^<c\b[^>]*>/.exec(cell)?.[0] ?? ''
      const type = /\bt="([^"]+)"/.exec(open)?.[1]
      const raw = /<v>([\s\S]*?)<\/v>/.exec(cell)?.[1]
      let value = ''
      if (type === 's') {
        value = strings[Number(raw)] ?? ''
      } else if (type === 'inlineStr') {
        value = (cell.match(/<t\b[^>]*>([\s\S]*?)<\/t>/g) ?? [])
          .map((run) => decodeXml(run.replace(/<[^>]*>/g, '')))
          .join('')
      } else if (type === 'b') {
        value = raw === '1' ? 'TRUE' : 'FALSE'
      } else if (raw !== undefined) {
        const style = Number(/\bs="(\d+)"/.exec(open)?.[1] ?? -1)
        value =
          type === undefined && dates.has(style) && /^-?\d+(\.\d+)?$/.test(raw)
            ? serialToDate(Number(raw))
            : decodeXml(raw)
      }
      const column = columnIndex(/\br="([A-Z]+)\d+"/.exec(open)?.[1] ?? '')
      const at = column >= 0 ? column : cells.length
      while (cells.length < at) {
        cells.push('')
      }
      cells[at] = value
    }
    if (cells.some((value) => value.trim() !== '')) {
      rows.push(cells)
    }
  }
  return rows
}

/** Excel: one page per sheet, the sheet name as a heading, rows as tables that repeat the header. */
export function readXlsx(bytes: Uint8Array): Parsed {
  const files = openZip(bytes, (name) =>
    /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml)$/.test(
      name
    )
  )
  const workbook = xmlText(files['xl/workbook.xml'])
  if (!workbook) {
    throw new ParseError('unreadable_file')
  }
  const rels = new Map<string, string>()
  for (const rel of xmlText(files['xl/_rels/workbook.xml.rels']).match(/<Relationship\b[^>]*>/g) ??
    []) {
    const id = /\bId="([^"]+)"/.exec(rel)?.[1]
    const target = /\bTarget="([^"]+)"/.exec(rel)?.[1]
    if (id && target) {
      rels.set(id, target.startsWith('/') ? target.slice(1) : `xl/${target}`)
    }
  }
  const strings = sharedStrings(xmlText(files['xl/sharedStrings.xml']))
  const dates = dateStyles(xmlText(files['xl/styles.xml']))
  const blocks: Block[] = []
  let page = 0
  for (const sheet of workbook.match(/<sheet\b[^>]*>/g) ?? []) {
    const part = rels.get(/r:id="([^"]+)"/.exec(sheet)?.[1] ?? '')
    const xml = part ? xmlText(files[part]) : ''
    if (!xml) {
      continue
    }
    page += 1
    const name = decodeXml(/\bname="([^"]*)"/.exec(sheet)?.[1] ?? `Sheet ${page}`)
    const rows = sheetRows(xml, strings, dates)
    if (rows.length > 0) {
      blocks.push({ kind: 'heading', level: 1, text: name, page }, ...tableBlocks(rows, page))
    }
  }
  return { blocks, pages: page }
}
