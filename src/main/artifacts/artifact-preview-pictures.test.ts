import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'

const { captureArtifactPage } = vi.hoisted(() => ({
  captureArtifactPage: vi.fn<(url: string) => Promise<Buffer | null>>()
}))
vi.mock('./artifact-preview-capture', () => ({ captureArtifactPage }))

import {
  clearArtifactPreviewPictures,
  readArtifactPreviewPicture,
  removeArtifactPreviewPicture
} from './artifact-preview-picture-cache'
import {
  artifactPreviewPicture,
  artifactPreviewUrl,
  cancelArtifactPreviewPicture
} from './artifact-preview-pictures'

it.each([
  ['https://share.octotek.io/a/abc', false, 'https://share.octotek.io/a/abc'],
  ['http://share.octotek.io/a/abc', false, null],
  ['https://share.octotek.io/a/other', false, null],
  ['https://share.octotek.io.evil.test/a/abc', false, null],
  ['https://eviloctotek.io/a/abc', false, null],
  ['https://user:pass@share.octotek.io/a/abc', false, null],
  ['https://portal.octotek.io/a/abc', false, null],
  ['https://share.octotek.io:8443/a/abc', false, null],
  ['file:///a/abc', true, null],
  ['http://127.0.0.1:8787/a/abc', false, null],
  ['http://127.0.0.1:8787/a/abc', true, 'http://127.0.0.1:8787/a/abc']
])('opens only the artifact own share page: %s (loopback %s)', (shareUrl, loopback, expected) => {
  expect(artifactPreviewUrl({ slug: 'abc', shareUrl }, loopback)).toBe(expected)
})

it('skips cards that left the view, and tries again after a sign-out cut a page short', async () => {
  const userDataPath = await mkdtemp(join(tmpdir(), 'artifact-pictures-'))
  const pages = new Map<string, (picture: Buffer | null) => void>()
  captureArtifactPage.mockImplementation(
    (url) => new Promise((resolve) => pages.set(url.split('/').at(-1) ?? '', resolve))
  )
  const request = (slug: string) => ({
    slug,
    updatedAt: '1',
    shareUrl: `https://share.octotek.io/a/${slug}`
  })
  const ask = (slug: string) =>
    artifactPreviewPicture(request(slug), {
      userDataPath,
      proxy: () => ({ httpProxyUrl: '', httpProxyBypassRules: '' }),
      allowLoopback: false
    })
  try {
    const first = [ask('a'), ask('b')]
    await vi.waitFor(() => expect([...pages.keys()].sort()).toEqual(['a', 'b']))
    const passed = ask('passed')
    const returned = ask('returned')
    cancelArtifactPreviewPicture(request('passed'))
    cancelArtifactPreviewPicture(request('returned'))
    const returnedAgain = ask('returned')

    pages.get('a')?.(Buffer.from('a'))
    await vi.waitFor(() => expect([...pages.keys()].sort()).toEqual(['a', 'b', 'returned']))
    expect(await passed).toBeNull()
    pages.get('returned')?.(Buffer.from('r'))
    expect(await returned).toBe(await returnedAgain)

    await clearArtifactPreviewPictures(userDataPath)
    pages.get('b')?.(null)
    await Promise.all(first)
    pages.clear()
    const afterSignIn = ask('b')
    await vi.waitFor(() => expect([...pages.keys()]).toEqual(['b']))
    pages.get('b')?.(Buffer.from('b'))
    expect(await afterSignIn).toBe('data:image/jpeg;base64,Yg==')

    pages.clear()
    const unshared = ask('gone')
    await vi.waitFor(() => expect([...pages.keys()]).toEqual(['gone']))
    await removeArtifactPreviewPicture(userDataPath, 'gone')
    pages.get('gone')?.(Buffer.from('g'))
    expect(await unshared).toBeNull()
    expect(await readArtifactPreviewPicture(userDataPath, 'gone', '1')).toBeNull()
    // Pictures of other artifacts stay.
    expect(await readArtifactPreviewPicture(userDataPath, 'b', '1')).toEqual(Buffer.from('b'))

    const signedOut = ask('late')
    await vi.waitFor(() => expect([...pages.keys()]).toEqual(['gone', 'late']))
    const cleared = clearArtifactPreviewPictures(userDataPath)
    pages.get('late')?.(Buffer.from('l'))
    expect(await signedOut).toBeNull()
    await cleared
    expect(await readArtifactPreviewPicture(userDataPath, 'late', '1')).toBeNull()
  } finally {
    await rm(userDataPath, { recursive: true, force: true })
  }
})
