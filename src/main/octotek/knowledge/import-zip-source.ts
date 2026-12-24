// OctoTEK: lists and reads the files of a ZIP picked for import, in memory. Nothing is unpacked to disk.
import { open, type FileHandle } from 'node:fs/promises'
import { promisify } from 'node:util'
import { crc32, inflateRaw } from 'node:zlib'
import { KB_MAX_FILE_BYTES } from '../../../shared/octotek/knowledge'
import {
  KB_IMPORT_PATH_MAX_LENGTH,
  KB_IMPORT_TOO_MANY_FILES
} from '../../../shared/octotek/knowledge-imports'
import {
  IMPORT_LIMITS,
  ImportSourceError,
  countImportFile,
  isHiddenImportFolder,
  type ImportLimits,
  type ImportSkip
} from './import-folder-source'

const inflate = promisify(inflateRaw)

const END_SIGNATURE = 0x06054b50
const END64_LOCATOR_SIGNATURE = 0x07064b50
const END64_SIGNATURE = 0x06064b50
const CENTRAL_SIGNATURE = 0x02014b50
const LOCAL_SIGNATURE = 0x04034b50
const END_BYTES = 22
const MAX_COMMENT_BYTES = 0xffff
const MAX_DIRECTORY_BYTES = 64 * 1024 * 1024
const MAX_RECORDS = 200_000
const UINT32_MAX = 0xffffffff
const UNIX = 3
const LINK_MODE = 0o120000
const MODE_KIND = 0o170000

export type ZipEntry = {
  path: string
  bytes: number
  packedBytes: number
  /** 0 is stored, 8 is deflate; anything else cannot be read here. */
  method: number
  encrypted: boolean
  crc: number
  headerOffset: number
}

export type ZipListing = { entries: ZipEntry[]; skipped: ImportSkip[] }
export type ZipRead = (position: number, length: number) => Promise<Buffer>

const unreadable = (): ImportSourceError => new ImportSourceError('file_unreadable')

/**
 * An entry name as a safe relative path with `/`, or null for one that points outside the
 * archive: absolute, a drive letter, or a `..` step.
 */
export function safeZipPath(name: string): string | null {
  const path = name.replace(/\\/g, '/')
  if (path.startsWith('/') || /^[A-Za-z]:/.test(path) || path.includes('\u0000')) {
    return null
  }
  const parts = path.split('/').filter((part) => part !== '' && part !== '.')
  return parts.includes('..') || parts.length === 0 ? null : parts.join('/').normalize('NFC')
}

function entryName(bytes: Buffer, utf8: boolean): string {
  if (!utf8) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      // Old archivers wrote a DOS code page; Latin-1 keeps every byte as some character.
      return bytes.toString('latin1')
    }
  }
  return bytes.toString('utf8')
}

const big = (buffer: Buffer, offset: number): number => {
  const value = buffer.readBigUInt64LE(offset)
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw unreadable()
  }
  return Number(value)
}

async function findDirectory(
  read: ZipRead,
  size: number
): Promise<{ offset: number; bytes: number }> {
  if (size < END_BYTES) {
    throw unreadable()
  }
  const tailBytes = Math.min(size, END_BYTES + MAX_COMMENT_BYTES)
  const tailStart = size - tailBytes
  const tail = await read(tailStart, tailBytes)
  let at = tail.length - END_BYTES
  while (at >= 0 && tail.readUInt32LE(at) !== END_SIGNATURE) {
    at -= 1
  }
  if (at < 0) {
    throw unreadable()
  }
  let bytes = tail.readUInt32LE(at + 12)
  let offset = tail.readUInt32LE(at + 16)
  const locatorAt = tailStart + at - 20
  if ((bytes === UINT32_MAX || offset === UINT32_MAX) && locatorAt >= 0) {
    const locator = await read(locatorAt, 20)
    if (locator.readUInt32LE(0) === END64_LOCATOR_SIGNATURE) {
      const end64 = await read(big(locator, 8), 56)
      if (end64.length < 56 || end64.readUInt32LE(0) !== END64_SIGNATURE) {
        throw unreadable()
      }
      bytes = big(end64, 40)
      offset = big(end64, 48)
    }
  }
  if (offset + bytes > size) {
    throw unreadable()
  }
  if (bytes > MAX_DIRECTORY_BYTES) {
    throw new ImportSourceError(KB_IMPORT_TOO_MANY_FILES)
  }
  return { offset, bytes }
}

/** The 64-bit sizes and offset a large entry keeps in its extra field. */
function zip64Fields(extra: Buffer, wanted: boolean[]): (number | null)[] {
  let at = 0
  while (at + 4 <= extra.length) {
    const kind = extra.readUInt16LE(at)
    const length = extra.readUInt16LE(at + 2)
    if (kind === 0x0001) {
      let field = at + 4
      return wanted.map((want) => {
        if (!want || field + 8 > at + 4 + length || field + 8 > extra.length) {
          return null
        }
        field += 8
        return big(extra, field - 8)
      })
    }
    at += 4 + length
  }
  return wanted.map(() => null)
}

/** The files a ZIP holds, from its directory. No file content is unpacked. */
export async function listZipEntries(
  read: ZipRead,
  size: number,
  limits: ImportLimits = IMPORT_LIMITS
): Promise<ZipListing> {
  const where = await findDirectory(read, size)
  const directory = await read(where.offset, where.bytes)
  const entries: ZipEntry[] = []
  const skipped: ImportSkip[] = []
  const totals = { files: 0, bytes: 0 }
  let at = 0
  let records = 0
  while (at + 46 <= directory.length && directory.readUInt32LE(at) === CENTRAL_SIGNATURE) {
    records += 1
    if (records > MAX_RECORDS) {
      throw new ImportSourceError(KB_IMPORT_TOO_MANY_FILES)
    }
    const madeBy = directory.readUInt16LE(at + 4)
    const flags = directory.readUInt16LE(at + 8)
    const method = directory.readUInt16LE(at + 10)
    const crc = directory.readUInt32LE(at + 16)
    const nameBytes = directory.readUInt16LE(at + 28)
    const extraBytes = directory.readUInt16LE(at + 30)
    const commentBytes = directory.readUInt16LE(at + 32)
    const mode = directory.readUInt32LE(at + 38) >>> 16
    const nameEnd = at + 46 + nameBytes
    if (nameEnd + extraBytes > directory.length) {
      throw unreadable()
    }
    const name = entryName(directory.subarray(at + 46, nameEnd), (flags & 0x800) !== 0)
    let bytes = directory.readUInt32LE(at + 24)
    let packedBytes = directory.readUInt32LE(at + 20)
    let headerOffset = directory.readUInt32LE(at + 42)
    if (bytes === UINT32_MAX || packedBytes === UINT32_MAX || headerOffset === UINT32_MAX) {
      const [bytes64, packed64, offset64] = zip64Fields(
        directory.subarray(nameEnd, nameEnd + extraBytes),
        [bytes === UINT32_MAX, packedBytes === UINT32_MAX, headerOffset === UINT32_MAX]
      )
      bytes = bytes64 ?? bytes
      packedBytes = packed64 ?? packedBytes
      headerOffset = offset64 ?? headerOffset
    }
    at = nameEnd + extraBytes + commentBytes
    if (name.endsWith('/') || name.endsWith('\\')) {
      continue
    }
    const path = safeZipPath(name)
    if (path === null) {
      skipped.push({ path: name.slice(0, KB_IMPORT_PATH_MAX_LENGTH), reason: 'unsafe_path' })
    } else if (madeBy >>> 8 === UNIX && (mode & MODE_KIND) === LINK_MODE) {
      skipped.push({ path, reason: 'link' })
    } else if (path.length > KB_IMPORT_PATH_MAX_LENGTH) {
      skipped.push({ path: path.slice(0, KB_IMPORT_PATH_MAX_LENGTH), reason: 'name_invalid' })
    } else if (!path.split('/').slice(0, -1).some(isHiddenImportFolder)) {
      // The sizes are the archive's own claim: this is the cap on a ZIP that unpacks to far more.
      countImportFile(totals, bytes, limits)
      entries.push({
        path,
        bytes,
        packedBytes,
        method,
        encrypted: (flags & 0x1) !== 0,
        crc,
        headerOffset
      })
    }
  }
  return { entries, skipped }
}

/** One file of a ZIP, unpacked in memory; null when it is protected, damaged or not what it claims. */
export async function readZipEntry(
  read: ZipRead,
  entry: ZipEntry,
  maxBytes: number = KB_MAX_FILE_BYTES
): Promise<Buffer | null> {
  if (
    entry.encrypted ||
    (entry.method !== 0 && entry.method !== 8) ||
    entry.bytes === 0 ||
    entry.bytes > maxBytes ||
    // Deflate never grows real data by more than a sliver, so a bigger claim is a lie.
    entry.packedBytes > maxBytes + 65_536
  ) {
    return null
  }
  try {
    const header = await read(entry.headerOffset, 30)
    if (header.length < 30 || header.readUInt32LE(0) !== LOCAL_SIGNATURE) {
      return null
    }
    const start = entry.headerOffset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28)
    const packed = await read(start, entry.packedBytes)
    if (packed.length !== entry.packedBytes) {
      return null
    }
    // The output cap stops a file that unpacks to more than its directory entry says.
    const bytes =
      entry.method === 0 ? packed : await inflate(packed, { maxOutputLength: entry.bytes })
    return bytes.length === entry.bytes && crc32(bytes) === entry.crc ? bytes : null
  } catch {
    return null
  }
}

export type OpenZip = { size: number; read: ZipRead; close: () => Promise<void> }

export async function openImportZip(path: string): Promise<OpenZip> {
  let handle: FileHandle
  try {
    handle = await open(path, 'r')
  } catch {
    throw unreadable()
  }
  const info = await handle.stat()
  return {
    size: info.size,
    read: async (position, length) => {
      const buffer = Buffer.alloc(length)
      const { bytesRead } = await handle.read(buffer, 0, length, position)
      return bytesRead === length ? buffer : buffer.subarray(0, bytesRead)
    },
    close: () => handle.close().catch(() => undefined)
  }
}
