import type { Block } from './parse/types'

/** A passage: what gets embedded, searched and cited. */
export type Chunk = {
  index: number
  /** Counts up at every heading, so "the whole section" can be read back in order. */
  section: number
  pageFrom: number | null
  pageTo: number | null
  /** The headings above the passage, outermost first: "Handbook > Leave > Sick leave". */
  heading: string | null
  content: string
  tokens: number
}

// About 350 tokens: long enough to hold one idea whole, short enough to stay on one topic.
export const TARGET_CHARS = 1400
export const MAX_CHARS = 2200
/** A section shorter than this shares a passage with the section after it. */
export const MIN_SECTION_CHARS = 200
const OVERLAP_CHARS = 180
export const MAX_CHUNKS = 5000

export const estimateTokens = (text: string): number => Math.ceil(text.length / 4)

/** Cuts an oversized block at sentence ends, then at spaces, never mid-word. */
export function splitLong(text: string, limit = MAX_CHARS): string[] {
  if (text.length <= limit) {
    return [text]
  }
  const parts: string[] = []
  let rest = text
  while (rest.length > limit) {
    const window = rest.slice(0, limit)
    let cut = -1
    for (const pattern of [/\n(?!.*\n)/s, /[.!?]["')\]]?\s(?!.*[.!?]["')\]]?\s)/s, /\s(?!.*\s)/s]) {
      const match = pattern.exec(window)
      if (match && match.index > limit * 0.4) {
        cut = match.index + match[0].length
        break
      }
    }
    if (cut === -1) {
      cut = limit
    }
    parts.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  if (rest) {
    parts.push(rest)
  }
  return parts.filter(Boolean)
}

/** A long table is cut between rows, and every part starts with the header row. */
function splitTable(text: string): string[] {
  if (text.length <= MAX_CHARS) {
    return [text]
  }
  const [header, ...rows] = text.split('\n')
  const parts: string[] = []
  let current: string[] = []
  let size = header.length
  for (const row of rows.flatMap((line) => splitLong(line, MAX_CHARS - header.length - 1))) {
    if (current.length > 0 && size + row.length + 1 > MAX_CHARS) {
      parts.push([header, ...current].join('\n'))
      current = []
      size = header.length
    }
    current.push(row)
    size += row.length + 1
  }
  if (current.length > 0) {
    parts.push([header, ...current].join('\n'))
  }
  return parts
}

function tail(text: string): string {
  if (text.length <= OVERLAP_CHARS) {
    return ''
  }
  const end = text.slice(-OVERLAP_CHARS)
  const sentence = /[.!?]\s+(\S[\s\S]*)$/.exec(end)
  return sentence ? sentence[1].trim() : ''
}

/**
 * Packs blocks into passages along the document's own structure: a passage never crosses a
 * heading, tables stay whole where they fit, and each passage carries the headings above it.
 */
export function chunkBlocks(blocks: Block[]): Chunk[] {
  const chunks: Chunk[] = []
  const trail: Array<{ level: number; text: string }> = []
  let section = 0
  let parts: string[] = []
  let size = 0
  let pageFrom: number | null = null
  let pageTo: number | null = null
  let carry = ''
  // The headings in force when the passage began; a merged passage is cited by its first section.
  let startTrail: string[] = []

  const flush = (keepCarry: boolean) => {
    if (parts.length === 0) {
      return
    }
    const content = parts.join('\n\n')
    chunks.push({
      index: chunks.length,
      section,
      pageFrom,
      pageTo,
      heading: startTrail.length > 0 ? startTrail.join(' > ').slice(0, 1000) : null,
      content,
      tokens: estimateTokens(content)
    })
    carry = keepCarry ? tail(parts.at(-1) ?? '') : ''
    parts = []
    size = 0
    pageFrom = null
    pageTo = null
  }
  const add = (text: string, page: number | undefined) => {
    if (parts.length === 0) {
      startTrail = trail.map((entry) => entry.text)
    }
    if (parts.length === 0 && carry) {
      parts.push(carry)
      size = carry.length
      carry = ''
    }
    parts.push(text)
    size += text.length + 2
    if (page !== undefined) {
      pageFrom = pageFrom ?? page
      pageTo = page
    }
  }

  for (const block of blocks) {
    if (chunks.length >= MAX_CHUNKS) {
      break
    }
    if (block.kind === 'heading') {
      // Why: files full of short labelled sections would otherwise become a passage per line.
      // A new page or slide always starts its own passage, so sources keep exact pages.
      const samePage = block.page === undefined || pageTo === null || block.page === pageTo
      const merge = size > 0 && size < MIN_SECTION_CHARS && samePage
      if (!merge) {
        flush(false)
      }
      const level = block.level ?? 1
      while (trail.length > 0 && (trail.at(-1)?.level ?? 0) >= level) {
        trail.pop()
      }
      trail.push({ level, text: block.text.slice(0, 200) })
      section += 1
      if (merge) {
        add(block.text.slice(0, 200), block.page)
      }
      continue
    }
    const pieces =
      block.kind === 'table' ? splitTable(block.text) : splitLong(block.text, TARGET_CHARS)
    for (const piece of pieces) {
      if (size > 0 && size + piece.length > TARGET_CHARS) {
        // Text flows on with a sentence of overlap; a table starts clean.
        flush(block.kind !== 'table')
      }
      if (block.kind === 'table') {
        carry = ''
      }
      add(piece, block.page)
      if (size >= TARGET_CHARS) {
        flush(block.kind !== 'table')
      }
    }
  }
  flush(false)
  return chunks.slice(0, MAX_CHUNKS)
}

/** What is embedded for a passage: its headings and the file name give it context. */
export function embeddingText(fileName: string, chunk: Chunk): string {
  const title = fileName.replace(/\.[A-Za-z0-9]+$/, '')
  return [chunk.heading ? `${title} > ${chunk.heading}` : title, chunk.content].join('\n\n')
}
