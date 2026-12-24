import { readCsv } from './csv'
import { readDocx } from './docx'
import { readHtml } from './html'
import { readPdf } from './pdf'
import { readPptx } from './pptx'
import { readMarkdown, readText } from './text'
import { MAX_BLOCKS, ParseError, type Parsed, type Reader } from './types'
import { readXlsx } from './xlsx'

/** The file types the service reads. The database allows exactly these extensions. */
export const READERS: Record<string, Reader> = {
  pdf: readPdf,
  docx: readDocx,
  pptx: readPptx,
  xlsx: readXlsx,
  csv: readCsv,
  html: readHtml,
  htm: readHtml,
  md: readMarkdown,
  markdown: readMarkdown,
  txt: readText
}

export async function parseFile(extension: string, bytes: Uint8Array): Promise<Parsed> {
  const reader = READERS[extension.toLowerCase()]
  if (!reader) {
    throw new ParseError('unreadable_file')
  }
  let parsed: Parsed
  try {
    parsed = await reader(bytes)
  } catch (error) {
    throw error instanceof ParseError ? error : new ParseError('unreadable_file')
  }
  const blocks = parsed.blocks
    .map((block) => ({ ...block, text: block.text.replace(/\u0000/g, '').trim() }))
    .filter((block) => block.text !== '')
    .slice(0, MAX_BLOCKS)
  if (!blocks.some((block) => block.kind !== 'heading')) {
    // Typically a scanned document: pages are pictures, with no text to read.
    throw new ParseError('no_text')
  }
  return { blocks, pages: parsed.pages }
}

export { ParseError } from './types'
export type { Block, Parsed } from './types'
