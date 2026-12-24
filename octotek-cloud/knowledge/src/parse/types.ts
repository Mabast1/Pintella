/** One piece of a document in reading order: a heading, a paragraph, a list or a table. */
export type Block = {
  kind: 'heading' | 'text' | 'table'
  text: string
  /** 1 to 6, for headings. */
  level?: number
  /** Page or slide number, from 1, when the format has them. */
  page?: number
}

export type Parsed = {
  blocks: Block[]
  /** Pages, slides or sheets; null when the format has none. */
  pages: number | null
}

export type Reader = (bytes: Uint8Array) => Promise<Parsed> | Parsed

/** Why a file could not be read. The code is stored on the version and shown to the uploader. */
export class ParseError extends Error {
  constructor(
    readonly code: 'unreadable_file' | 'no_text' | 'too_large_unpacked' | 'encrypted_file'
  ) {
    super(code)
  }
}

export const MAX_UNPACKED_BYTES = 80 * 1024 * 1024
export const MAX_BLOCKS = 60_000
