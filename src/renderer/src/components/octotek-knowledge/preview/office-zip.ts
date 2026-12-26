import { unzipSync } from 'fflate'

export type OfficeFileErrorCode = 'unreadable_file' | 'encrypted_file' | 'too_large_unpacked'

export class OfficeFileError extends Error {
  constructor(readonly code: OfficeFileErrorCode) {
    super(code)
  }
}

export const officeErrorCode = (error: unknown): OfficeFileErrorCode =>
  error instanceof OfficeFileError ? error.code : 'unreadable_file'

const MAX_UNPACKED_BYTES = 200 * 1024 * 1024
const MAX_XML_BYTES = 80 * 1024 * 1024
const MAX_PARTS = 20_000

export type OfficePackage = {
  has: (name: string) => boolean
  names: readonly string[]
  bytes: (name: string) => Uint8Array | null
  text: (name: string) => string
  /** Null when the part is missing or is not XML. */
  xml: (name: string) => Element | null
  /** The parts a part points to, by relationship id; `external` ones are addresses, never loaded. */
  rels: (name: string) => ReadonlyMap<string, OfficeRelation>
}

export type OfficeRelation = { target: string; type: string; external: boolean }

/** Opens a Word, Excel or PowerPoint file. Parts unpack only when asked for, within one budget. */
export function openOfficeFile(file: Uint8Array): OfficePackage {
  const sizes = new Map<string, number>()
  try {
    unzipSync(file, {
      filter: ({ name, originalSize }) => {
        sizes.set(name, originalSize)
        if (sizes.size > MAX_PARTS) {
          throw new OfficeFileError('too_large_unpacked')
        }
        return false
      }
    })
  } catch (error) {
    if (error instanceof OfficeFileError) {
      throw error
    }
    // A password-protected Office file is an OLE container, not a zip.
    const locked = file[0] === 0xd0 && file[1] === 0xcf && file[2] === 0x11 && file[3] === 0xe0
    throw new OfficeFileError(locked ? 'encrypted_file' : 'unreadable_file')
  }
  let unpacked = 0
  const texts = new Map<string, string>()
  const documents = new Map<string, Element | null>()
  const relations = new Map<string, ReadonlyMap<string, OfficeRelation>>()

  const bytes = (name: string): Uint8Array | null => {
    const size = sizes.get(name)
    if (size === undefined) {
      return null
    }
    unpacked += size
    if (unpacked > MAX_UNPACKED_BYTES) {
      throw new OfficeFileError('too_large_unpacked')
    }
    try {
      return unzipSync(file, { filter: (entry) => entry.name === name })[name] ?? null
    } catch {
      throw new OfficeFileError('unreadable_file')
    }
  }
  const text = (name: string): string => {
    let value = texts.get(name)
    if (value === undefined) {
      if ((sizes.get(name) ?? 0) > MAX_XML_BYTES) {
        throw new OfficeFileError('too_large_unpacked')
      }
      const raw = bytes(name)
      value = raw ? new TextDecoder().decode(raw) : ''
      texts.set(name, value)
    }
    return value
  }
  const xml = (name: string): Element | null => {
    let root = documents.get(name)
    if (root === undefined) {
      root = parseXml(text(name))
      documents.set(name, root)
      texts.delete(name)
    }
    return root
  }
  const rels = (name: string): ReadonlyMap<string, OfficeRelation> => {
    let found = relations.get(name)
    if (!found) {
      const slash = name.lastIndexOf('/')
      const folder = name.slice(0, slash + 1)
      const root = xml(`${folder}_rels/${name.slice(slash + 1)}.rels`)
      found = new Map(
        kids(root, 'Relationship').map((rel) => {
          const external = rel.getAttribute('TargetMode') === 'External'
          const target = rel.getAttribute('Target') ?? ''
          return [
            rel.getAttribute('Id') ?? '',
            {
              target: external ? target : resolvePart(folder, target),
              type: rel.getAttribute('Type')?.split('/').at(-1) ?? '',
              external
            }
          ]
        })
      )
      relations.set(name, found)
    }
    return found
  }
  return { has: (name) => sizes.has(name), names: [...sizes.keys()], bytes, text, xml, rels }
}

function resolvePart(folder: string, target: string): string {
  if (target.startsWith('/')) {
    return target.slice(1)
  }
  const steps = folder.split('/').filter(Boolean)
  for (const step of target.split('/')) {
    if (step === '..') {
      steps.pop()
    } else if (step !== '.' && step !== '') {
      steps.push(step)
    }
  }
  return steps.join('/')
}

export function parseXml(source: string): Element | null {
  if (!source) {
    return null
  }
  const root = new DOMParser().parseFromString(source, 'application/xml')
  return root.getElementsByTagName('parsererror').length > 0 ? null : root.documentElement
}

/** Child elements by local name, whatever prefix the file gave the namespace. */
export function kids(parent: Element | null | undefined, name?: string): Element[] {
  return parent
    ? Array.from(parent.children).filter((child) => name === undefined || child.localName === name)
    : []
}

/** The element at a path of local names below `parent`. */
export function kid(parent: Element | null | undefined, ...path: string[]): Element | null {
  let at: Element | null = parent ?? null
  for (const name of path) {
    at = at ? (Array.from(at.children).find((child) => child.localName === name) ?? null) : null
  }
  return at
}

export const num = (element: Element | null | undefined, name: string): number | null => {
  const value = element?.getAttribute(name)
  return value === null || value === undefined || value === '' || !Number.isFinite(Number(value))
    ? null
    : Number(value)
}

export const flag = (element: Element | null | undefined, name: string): boolean | null => {
  const value = element?.getAttribute(name)
  return value === null || value === undefined
    ? null
    : value === '1' || value === 'true' || value === 'on'
}

const REL_NAMESPACES = [
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  'http://purl.oclc.org/ooxml/officeDocument/relationships'
]

export const relId = (element: Element | null | undefined, name = 'id'): string | null => {
  for (const namespace of REL_NAMESPACES) {
    const value = element?.getAttributeNS(namespace, name)
    if (value) {
      return value
    }
  }
  return null
}
