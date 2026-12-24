import { ParseError, type Block, type Parsed } from './types'
import { decodeXml, openZip, xmlText } from './zip'

/** Style id to heading level, read from the file's own styles (ids differ by language). */
function headingStyles(stylesXml: string): Map<string, number> {
  const levels = new Map<string, number>()
  for (const style of stylesXml.match(/<w:style\b[\s\S]*?<\/w:style>/g) ?? []) {
    const id = /w:styleId="([^"]+)"/.exec(style)?.[1]
    if (!id) {
      continue
    }
    const name = /<w:name\s+w:val="([^"]+)"/.exec(style)?.[1]?.toLowerCase() ?? ''
    const outline = /<w:outlineLvl\s+w:val="(\d)"/.exec(style)?.[1]
    const named = /^heading (\d)$/.exec(name)?.[1]
    if (named) {
      levels.set(id, Number(named))
    } else if (name === 'title') {
      levels.set(id, 1)
    } else if (outline !== undefined && Number(outline) < 6) {
      levels.set(id, Number(outline) + 1)
    }
  }
  return levels
}

function paragraphText(xml: string): string {
  let text = ''
  const pattern = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:(?:br|cr)\b[^>]*\/>/g
  for (let match = pattern.exec(xml); match; match = pattern.exec(xml)) {
    if (match[1] !== undefined) {
      text += decodeXml(match[1])
    } else {
      text += match[0].startsWith('<w:tab') ? '\t' : '\n'
    }
  }
  return text.replace(/[ \t]+\n/g, '\n').trim()
}

/** Word documents: paragraphs, headings by style, lists and tables, in reading order. */
export function readDocx(bytes: Uint8Array): Parsed {
  const files = openZip(bytes, (name) => name === 'word/document.xml' || name === 'word/styles.xml')
  const document = xmlText(files['word/document.xml'])
  if (!document) {
    throw new ParseError('unreadable_file')
  }
  const levels = headingStyles(xmlText(files['word/styles.xml']))
  const blocks: Block[] = []
  const table: string[][][] = []
  const pattern =
    /<w:tbl>|<w:tbl\s[^>]*>|<\/w:tbl>|<w:tr\b[^>]*>|<w:tc\b[^>]*>|<w:p\/>|<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g
  for (let match = pattern.exec(document); match; match = pattern.exec(document)) {
    const token = match[0]
    if (token.startsWith('<w:tbl')) {
      table.push([])
    } else if (token === '</w:tbl>') {
      const rows = table.pop() ?? []
      const text = rows
        .filter((row) => row.some(Boolean))
        .map(
          (row) =>
            `| ${row.map((cell) => cell.replace(/\s+/g, ' ').replace(/\|/g, '/')).join(' | ')} |`
        )
        .join('\n')
      if (table.length > 0) {
        // A table inside a cell reads as that cell's text.
        table.at(-1)?.at(-1)?.push(text.replace(/\n/g, '; '))
      } else if (text) {
        blocks.push({ kind: 'table', text })
      }
    } else if (token.startsWith('<w:tr')) {
      table.at(-1)?.push([])
    } else if (token.startsWith('<w:tc')) {
      table.at(-1)?.at(-1)?.push('')
    } else if (token !== '<w:p/>') {
      const text = paragraphText(token)
      if (!text) {
        continue
      }
      const row = table.at(-1)?.at(-1)
      if (row) {
        const index = Math.max(row.length - 1, 0)
        row[index] = row[index] ? `${row[index]} ${text}` : text
        continue
      }
      const style = /<w:pStyle\s+w:val="([^"]+)"/.exec(token)?.[1]
      const level = style ? levels.get(style) : undefined
      if (level && text.length <= 300) {
        blocks.push({ kind: 'heading', level, text: text.replace(/\s+/g, ' ') })
      } else {
        blocks.push({ kind: 'text', text: /<w:numPr>/.test(token) ? `- ${text}` : text })
      }
    }
  }
  return { blocks, pages: null }
}
