import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync, type Zippable } from 'fflate'
import { afterEach, describe, expect, it } from 'vitest'
import { ImportSourceError, listImportFolder, readImportFolderFile } from './import-folder-source'
import { listZipEntries, readZipEntry, safeZipPath, type ZipRead } from './import-zip-source'
import { planKnowledgeImport } from './knowledge-import-plans'

const text = (value: string): Uint8Array => new TextEncoder().encode(value)
const readerOf =
  (zip: Uint8Array): ZipRead =>
  async (position, length) =>
    Buffer.from(zip.subarray(position, position + length))
const list = (files: Zippable, limits?: { maxFiles: number; maxTotalBytes: number }) => {
  const zip = zipSync(files)
  return listZipEntries(readerOf(zip), zip.length, limits).then((listing) => ({ zip, ...listing }))
}

let scratch: string | null = null
afterEach(async () => {
  if (scratch) {
    await rm(scratch, { recursive: true, force: true })
    scratch = null
  }
})

describe('safeZipPath', () => {
  it('turns Windows separators into slashes and refuses paths that leave the archive', () => {
    expect(safeZipPath('Policies\\Travel\\visa.md')).toBe('Policies/Travel/visa.md')
    expect(safeZipPath('./a//b.txt')).toBe('a/b.txt')
    expect(safeZipPath('../../etc/passwd')).toBeNull()
    expect(safeZipPath('a/..\\..\\b.txt')).toBeNull()
    expect(safeZipPath('/etc/passwd')).toBeNull()
    expect(safeZipPath('\\\\server\\share\\x.txt')).toBeNull()
    expect(safeZipPath('C:\\Windows\\x.txt')).toBeNull()
    expect(safeZipPath('c:x.txt')).toBeNull()
  })
})

describe('listZipEntries', () => {
  it('lists files with safe paths and reports unsafe ones and links instead of reading them', async () => {
    const { zip, entries, skipped } = await list({
      'Policies/Reisekosten Übersicht.md': text('# Reisekosten'),
      'Policies\\Travel\\visa.txt': [text('visa rules'), { level: 0 }],
      'Policies/日本語/就業規則.txt': text('rules'),
      '../evil.txt': text('x'),
      '/abs.txt': text('x'),
      'C:\\Users\\evil.txt': text('x'),
      'Policies/link.txt': [text('/etc/passwd'), { os: 3, attrs: (0o120777 << 16) >>> 0 }],
      '__MACOSX/Policies/._visa.txt': text('x'),
      '.git/config': text('x')
    })
    expect(entries.map((entry) => [entry.path, entry.bytes])).toEqual([
      ['Policies/Reisekosten Übersicht.md', 13],
      ['Policies/Travel/visa.txt', 10],
      ['Policies/日本語/就業規則.txt', 5]
    ])
    expect(skipped).toEqual([
      { path: '../evil.txt', reason: 'unsafe_path' },
      { path: '/abs.txt', reason: 'unsafe_path' },
      { path: 'C:\\Users\\evil.txt', reason: 'unsafe_path' },
      { path: 'Policies/link.txt', reason: 'link' }
    ])
    const read = readerOf(zip)
    expect((await readZipEntry(read, entries[0]))?.toString()).toBe('# Reisekosten')
    expect((await readZipEntry(read, entries[1]))?.toString()).toBe('visa rules')
  })

  it('stops at the file cap and at the unpacked size cap', async () => {
    const files = { 'a.txt': text('aaaa'), 'b.txt': text('bbbb'), 'c.txt': text('cccc') }
    await expect(list(files, { maxFiles: 2, maxTotalBytes: 1000 })).rejects.toMatchObject({
      code: 'import_too_many_files'
    })
    await expect(list(files, { maxFiles: 10, maxTotalBytes: 11 })).rejects.toMatchObject({
      code: 'import_too_big'
    })
    await expect(listZipEntries(readerOf(text('not a zip at all, no')), 20)).rejects.toBeInstanceOf(
      ImportSourceError
    )
  })

  it('refuses an entry that unpacks to more than its directory entry claims', async () => {
    const { zip, entries } = await list({ 'bomb.txt': text('A'.repeat(100_000)) })
    const read = readerOf(zip)
    expect((await readZipEntry(read, entries[0]))?.length).toBe(100_000)
    expect(await readZipEntry(read, { ...entries[0], bytes: 1000 })).toBeNull()
    expect(await readZipEntry(read, entries[0], 50_000)).toBeNull()
    expect(await readZipEntry(read, { ...entries[0], crc: 1 })).toBeNull()
    expect(await readZipEntry(read, { ...entries[0], encrypted: true })).toBeNull()
  })
})

describe('listImportFolder', () => {
  it('lists files with slash paths under the prefix, skips links and never follows them', async () => {
    scratch = await mkdtemp(join(tmpdir(), 'kb-import-'))
    const root = join(scratch, 'Policies 2026')
    const outside = join(scratch, 'outside')
    await mkdir(join(root, 'Travel', 'Übersee'), { recursive: true })
    await mkdir(join(root, '.git'), { recursive: true })
    await mkdir(outside)
    await writeFile(join(root, 'handbook.md'), 'handbook')
    await writeFile(join(root, 'Travel', 'visa.txt'), 'visa')
    await writeFile(join(root, 'Travel', 'Übersee', '就業規則.txt'), 'rules')
    await writeFile(join(root, '.git', 'config'), 'x')
    await writeFile(join(root, '.DS_Store'), 'x')
    await writeFile(join(outside, 'secret.txt'), 'secret')
    // Windows needs a special right for file links; the folder junction covers it there.
    const fileLinks = process.platform !== 'win32'
    if (fileLinks) {
      await symlink(join(outside, 'secret.txt'), join(root, 'secret-link.txt'))
    }
    await symlink(outside, join(root, 'outside-link'), 'junction')

    const listing = await listImportFolder(root, 'Policies 2026')
    expect(listing.entries.map((entry) => [entry.path, entry.bytes])).toEqual([
      ['Policies 2026/.DS_Store', 1],
      ['Policies 2026/handbook.md', 8],
      ['Policies 2026/Travel/visa.txt', 4],
      ['Policies 2026/Travel/Übersee/就業規則.txt', 5]
    ])
    expect(listing.skipped).toEqual([
      { path: 'Policies 2026/outside-link', reason: 'link' },
      ...(fileLinks ? [{ path: 'Policies 2026/secret-link.txt', reason: 'link' }] : [])
    ])
    expect((await readImportFolderFile(listing.root, listing.entries[2].file))?.toString()).toBe(
      'visa'
    )
    // A link put in place of a listed file after the listing is not read either.
    expect(await readImportFolderFile(listing.root, join(root, 'secret-link.txt'))).toBeNull()
    expect(
      await readImportFolderFile(listing.root, join(root, 'outside-link', 'secret.txt'))
    ).toBeNull()

    await expect(
      listImportFolder(root, '', { maxFiles: 3, maxTotalBytes: 1000 })
    ).rejects.toMatchObject({ code: 'import_too_many_files' })
    await expect(
      listImportFolder(root, '', { maxFiles: 10, maxTotalBytes: 10 })
    ).rejects.toMatchObject({ code: 'import_too_big' })
  })
})

describe('planKnowledgeImport', () => {
  it('says what is wrong with a damaged ZIP file and with a single file, before any call', async () => {
    scratch = await mkdtemp(join(tmpdir(), 'kb-import-'))
    await writeFile(join(scratch, 'broken.zip'), 'this is not an archive')
    await writeFile(join(scratch, 'notes.txt'), 'notes')
    const never = async (): Promise<never> => {
      throw new Error('the service must not be called')
    }
    expect(await planKnowledgeImport(never, 't', join(scratch, 'broken.zip'))).toEqual({
      ok: false,
      error: 'import_not_zip'
    })
    expect(await planKnowledgeImport(never, 't', join(scratch, 'notes.txt'))).toEqual({
      ok: false,
      error: 'import_single_file'
    })
    expect(await planKnowledgeImport(never, 't', join(scratch, 'notes.txt'), 'zip')).toEqual({
      ok: false,
      error: 'import_not_zip'
    })
    expect(await planKnowledgeImport(never, 't', join(scratch, 'missing'))).toEqual({
      ok: false,
      error: 'file_unreadable'
    })
  })
})
