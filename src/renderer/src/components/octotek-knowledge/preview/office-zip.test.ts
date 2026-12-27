import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { officeErrorCode, openOfficeFile } from './office-zip'

const codeOf = (run: () => unknown): string | null => {
  try {
    run()
    return null
  } catch (error) {
    return officeErrorCode(error)
  }
}

/** Rewrites the unpacked size a zip claims for its only entry, in its list of contents. */
function claimSize(zip: Uint8Array, size: number): Uint8Array {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  for (let at = 0; at + 4 < zip.length; at += 1) {
    if (view.getUint32(at, true) === 0x02014b50) {
      view.setUint32(at + 24, size, true)
    }
  }
  return zip
}

// Bytes that do not pack, since a claim far out of line with the packed size is refused earlier.
let seed = 1
const noise = Uint8Array.from({ length: 300_000 }, () => {
  seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0
  return (seed >>> 16) & 255
})

describe('openOfficeFile', () => {
  it('reads parts only when asked', () => {
    const file = openOfficeFile(zipSync({ 'a.xml': strToU8('<a/>') }))
    expect(file.text('a.xml')).toBe('<a/>')
    expect(file.bytes('missing.xml')).toBeNull()
  })

  it('refuses parts that unpack past the budget, before unpacking them', () => {
    const file = openOfficeFile(claimSize(zipSync({ 'a.bin': noise }), 250 * 1024 * 1024))
    expect(codeOf(() => file.bytes('a.bin'))).toBe('too_large_unpacked')
  })

  it('never unpacks more than a part claims', () => {
    const file = openOfficeFile(claimSize(zipSync({ 'a.bin': new Uint8Array(5_000_000) }), 10))
    let length = 0
    const code = codeOf(() => {
      length = file.bytes('a.bin')?.length ?? 0
    })
    expect(code === 'unreadable_file' || length <= 10).toBe(true)
  })

  it('tells a locked file from a broken one', () => {
    const locked = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0])
    expect(codeOf(() => openOfficeFile(locked))).toBe('encrypted_file')
    expect(codeOf(() => openOfficeFile(strToU8('hello')))).toBe('unreadable_file')
  })
})
