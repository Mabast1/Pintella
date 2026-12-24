import { unzipSync, type Unzipped } from 'fflate'
import { MAX_UNPACKED_BYTES, ParseError } from './types'

/**
 * Opens an Office file (a zip), keeping only the parts `wanted` accepts. Refuses archives that
 * unpack to more than the limit, so a small crafted file cannot exhaust the worker's memory.
 */
export function openZip(bytes: Uint8Array, wanted: (name: string) => boolean): Unzipped {
  let total = 0
  try {
    return unzipSync(bytes, {
      filter(file) {
        if (!wanted(file.name)) {
          return false
        }
        total += file.originalSize
        if (total > MAX_UNPACKED_BYTES) {
          throw new ParseError('too_large_unpacked')
        }
        return true
      }
    })
  } catch (error) {
    if (error instanceof ParseError) {
      throw error
    }
    // Password-protected Office files are not zips at all (an OLE container).
    const ole = bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0
    throw new ParseError(ole ? 'encrypted_file' : 'unreadable_file')
  }
}

export const xmlText = (bytes: Uint8Array | undefined): string =>
  bytes ? new TextDecoder('utf-8').decode(bytes) : ''

export function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (whole, name: string) => {
    switch (name.toLowerCase()) {
      case 'amp':
        return '&'
      case 'lt':
        return '<'
      case 'gt':
        return '>'
      case 'quot':
        return '"'
      case 'apos':
        return "'"
      default: {
        const code =
          name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1))
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : whole
      }
    }
  })
}

/** Numeric order for part names such as slide2.xml and slide10.xml. */
export const byNumber = (a: string, b: string): number =>
  Number(/(\d+)\.xml$/.exec(a)?.[1] ?? 0) - Number(/(\d+)\.xml$/.exec(b)?.[1] ?? 0)
