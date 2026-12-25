import { expect, it, vi } from 'vitest'

vi.mock('./artifact-preview-capture', () => ({ captureArtifactPage: vi.fn() }))

import { artifactPreviewUrl } from './artifact-preview-pictures'

it.each([
  ['https://share.octotek.io/a/abc', false, 'https://share.octotek.io/a/abc'],
  ['http://share.octotek.io/a/abc', false, null],
  ['https://share.octotek.io/a/other', false, null],
  ['https://share.octotek.io.evil.test/a/abc', false, null],
  ['https://eviloctotek.io/a/abc', false, null],
  ['https://user:pass@share.octotek.io/a/abc', false, null],
  ['file:///a/abc', true, null],
  ['http://127.0.0.1:8787/a/abc', false, null],
  ['http://127.0.0.1:8787/a/abc', true, 'http://127.0.0.1:8787/a/abc']
])('opens only the artifact own share page: %s (loopback %s)', (shareUrl, loopback, expected) => {
  expect(artifactPreviewUrl({ slug: 'abc', shareUrl }, loopback)).toBe(expected)
})
