import { getDocumentProxy } from 'unpdf'
import { ParseError, type Block, type Parsed } from './types'

type Line = { text: string; height: number }
type TextItem = { str?: string; hasEOL?: boolean; height?: number; transform?: number[] }

/** The body text size: the one most of the characters are set in. */
function bodyHeight(lines: Line[]): number {
  const weight = new Map<number, number>()
  for (const line of lines) {
    if (line.height > 0) {
      const size = Math.round(line.height * 2) / 2
      weight.set(size, (weight.get(size) ?? 0) + line.text.length)
    }
  }
  return [...weight.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0
}

function pageLines(items: TextItem[]): Line[] {
  const lines: Line[] = []
  let text = ''
  let height = 0
  let lastY: number | undefined
  const flush = () => {
    const clean = text.replace(/\s+/g, ' ').trim()
    if (clean) {
      lines.push({ text: clean, height })
    }
    text = ''
    height = 0
  }
  for (const item of items) {
    if (typeof item.str !== 'string') {
      continue
    }
    const y = item.transform?.[5]
    // A jump in the baseline is a new line even when the file marks no line end.
    if (lastY !== undefined && y !== undefined && Math.abs(y - lastY) > 2 && text) {
      flush()
    }
    text += item.str
    height = Math.max(height, item.height ?? 0)
    lastY = y ?? lastY
    if (item.hasEOL) {
      flush()
      lastY = undefined
    }
  }
  flush()
  return lines
}

/**
 * PDF, one page at a time so every passage keeps its page number. Lines set clearly larger
 * than the body text are taken as headings. Scanned pages have no text and are skipped.
 */
export async function readPdf(bytes: Uint8Array): Promise<Parsed> {
  let document: Awaited<ReturnType<typeof getDocumentProxy>>
  try {
    document = await getDocumentProxy(bytes)
  } catch (error) {
    const name = (error as { name?: string }).name
    throw new ParseError(name === 'PasswordException' ? 'encrypted_file' : 'unreadable_file')
  }
  const pages: Line[][] = []
  try {
    for (let number = 1; number <= document.numPages; number += 1) {
      const page = await document.getPage(number)
      const content = await page.getTextContent()
      pages.push(pageLines(content.items as TextItem[]))
      page.cleanup()
    }
  } finally {
    await (document as unknown as { destroy?: () => Promise<void> }).destroy?.()
  }
  const body = bodyHeight(pages.flat())
  // Running headers and footers: the same short line on most pages.
  const repeats = new Map<string, number>()
  for (const lines of pages) {
    for (const line of new Set([lines[0]?.text, lines.at(-1)?.text])) {
      const key = line?.replace(/\d+/g, '#')
      if (key && key.length < 80) {
        repeats.set(key, (repeats.get(key) ?? 0) + 1)
      }
    }
  }
  const furniture = (text: string) =>
    pages.length >= 4 && (repeats.get(text.replace(/\d+/g, '#')) ?? 0) >= pages.length * 0.6
  const blocks: Block[] = []
  pages.forEach((lines, index) => {
    const page = index + 1
    let paragraph: string[] = []
    const flush = () => {
      if (paragraph.length > 0) {
        blocks.push({ kind: 'text', text: paragraph.join('\n'), page })
        paragraph = []
      }
    }
    lines.forEach((line, at) => {
      if ((at === 0 || at === lines.length - 1) && furniture(line.text)) {
        return
      }
      const big = body > 0 && line.height >= body * 1.18 && line.text.length <= 140
      if (big && !/[.,;:]$/.test(line.text)) {
        flush()
        const level = line.height >= body * 1.6 ? 1 : line.height >= body * 1.35 ? 2 : 3
        blocks.push({ kind: 'heading', level, text: line.text, page })
      } else {
        paragraph.push(line.text)
        // A short line that ends a sentence closes the paragraph.
        if (/[.!?:]$/.test(line.text) && line.text.length < 60) {
          flush()
        }
      }
    })
    flush()
  })
  return { blocks, pages: pages.length }
}
