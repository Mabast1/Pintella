import { decodeText, tidy } from './text'
import type { Block, Parsed } from './types'

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '-',
  mdash: '-',
  hellip: '...',
  rsquo: "'",
  lsquo: "'",
  rdquo: '"',
  ldquo: '"',
  copy: '(c)',
  reg: '(R)',
  trade: '(TM)'
}

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code =
        name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1))
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    }
    return ENTITIES[name.toLowerCase()] ?? whole
  })
}

const inline = (html: string): string =>
  tidy(decodeEntities(html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '')))

function tableText(html: string): string {
  const rows = html.match(/<tr\b[\s\S]*?<\/tr>/gi) ?? []
  return rows
    .map((row) => {
      const cells = row.match(/<t[hd]\b[\s\S]*?<\/t[hd]>/gi) ?? []
      return `| ${cells.map((cell) => inline(cell).replace(/\n+/g, ' ').replace(/\|/g, '/')).join(' | ')} |`
    })
    .filter((row) => row.replace(/[| ]/g, '') !== '')
    .join('\n')
}

/** HTML to headings, paragraphs and tables. Scripts, styles and page furniture are dropped. */
export function htmlBlocks(source: string): Block[] {
  let html = source
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(
      /<(script|style|noscript|template|svg|head|nav|footer|iframe)\b[\s\S]*?<\/\1\s*>/gi,
      ' '
    )
  const body = /<body\b[^>]*>([\s\S]*)<\/body\s*>/i.exec(html)
  html = body ? body[1] : html
  const blocks: Block[] = []
  const pattern = /<(h[1-6]|table)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi
  let last = 0
  const prose = (chunk: string) => {
    const text = tidy(
      decodeEntities(
        chunk
          .replace(/<li\b[^>]*>/gi, '\n- ')
          .replace(/<br\s*\/?>/gi, '\n')
          .replace(
            /<\/(p|div|section|article|li|ul|ol|blockquote|pre|tr|dd|dt|figure)\s*>/gi,
            '\n\n'
          )
          .replace(/<[^>]*>/g, '')
      )
    )
    for (const part of text.split(/\n{2,}/)) {
      if (part.trim()) {
        blocks.push({ kind: 'text', text: part.trim() })
      }
    }
  }
  for (let match = pattern.exec(html); match; match = pattern.exec(html)) {
    prose(html.slice(last, match.index))
    last = match.index + match[0].length
    const tag = match[1].toLowerCase()
    if (tag === 'table') {
      const text = tableText(match[0])
      if (text) {
        blocks.push({ kind: 'table', text })
      }
    } else {
      const text = inline(match[2]).replace(/\n+/g, ' ')
      if (text) {
        blocks.push({ kind: 'heading', level: Number(tag[1]), text })
      }
    }
  }
  prose(html.slice(last))
  return blocks
}

export function readHtml(bytes: Uint8Array): Parsed {
  return { blocks: htmlBlocks(decodeText(bytes)), pages: null }
}
