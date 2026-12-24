import { ParseError, type Block, type Parsed } from './types'

export function decodeText(bytes: Uint8Array): string {
  // UTF-16 files (Windows exports) announce themselves with a byte order mark.
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2))
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2))
  }
  const text = new TextDecoder('utf-8').decode(bytes)
  if (text.includes('\u0000')) {
    throw new ParseError('unreadable_file')
  }
  return text.replace(/^\ufeff/, '')
}

export const tidy = (text: string): string =>
  text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

/** Paragraphs split on blank lines. */
export function paragraphs(text: string, page?: number): Block[] {
  return tidy(text)
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => ({ kind: 'text' as const, text: part, page }))
}

export function readText(bytes: Uint8Array): Parsed {
  return { blocks: paragraphs(decodeText(bytes)), pages: null }
}

/** Markdown: `#` headings become headings, fenced code and tables stay whole. */
export function readMarkdown(bytes: Uint8Array): Parsed {
  return { blocks: markdownBlocks(decodeText(bytes)), pages: null }
}

export function markdownBlocks(source: string, page?: number): Block[] {
  const blocks: Block[] = []
  let buffer: string[] = []
  let fence: string | null = null
  const flush = () => {
    const text = buffer.join('\n').trim()
    buffer = []
    if (!text) {
      return
    }
    const lines = text.split('\n')
    const table = lines.length > 1 && lines.every((line) => line.trim().startsWith('|'))
    blocks.push({ kind: table ? 'table' : 'text', text, page })
  }
  for (const line of source.replace(/\r\n?/g, '\n').split('\n')) {
    const fenceMark = /^\s*(```+|~~~+)/.exec(line)?.[1]
    if (fence) {
      buffer.push(line)
      if (fenceMark && fenceMark.startsWith(fence)) {
        fence = null
        flush()
      }
      continue
    }
    if (fenceMark) {
      flush()
      fence = fenceMark.slice(0, 3)
      buffer.push(line)
      continue
    }
    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line)
    if (heading) {
      flush()
      if (heading[2]) {
        blocks.push({ kind: 'heading', level: heading[1].length, text: heading[2], page })
      }
    } else if (line.trim() === '') {
      flush()
    } else {
      buffer.push(line.replace(/[ \t]+$/, ''))
    }
  }
  flush()
  return blocks
}
