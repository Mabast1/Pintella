import type {
  ArtifactPreviewPicture,
  ArtifactPreviewPictureRequest
} from '../../shared/artifacts/artifact-preview-picture'
import { OCTOTEK_LOGIN_URL } from '../../shared/branding/cloud-sign-in'
import type { NetworkProxySettings } from '../../shared/network/network-proxy'
import { captureArtifactPage } from './artifact-preview-capture'
import {
  artifactPreviewGeneration,
  readArtifactPreviewPicture,
  saveArtifactPreviewPicture
} from './artifact-preview-picture-cache'

const MAX_AT_ONCE = 2
/** A page that gave no picture is not opened again each time its card scrolls by. */
const RETRY_AFTER_MS = 10 * 60 * 1000

const SHARE_DOMAIN = new URL(OCTOTEK_LOGIN_URL).hostname.split('.').slice(-2).join('.')
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]'])

/** Only this artifact's own page on the share service is ever opened. */
export function artifactPreviewUrl(
  { slug, shareUrl }: Pick<ArtifactPreviewPictureRequest, 'slug' | 'shareUrl'>,
  allowLoopback: boolean
): string | null {
  const url = URL.parse(shareUrl)
  if (!url || url.username || url.password || url.pathname.split('/').at(-1) !== slug) {
    return null
  }
  const shared =
    url.protocol === 'https:' &&
    (url.hostname === SHARE_DOMAIN || url.hostname.endsWith(`.${SHARE_DOMAIN}`))
  const local = allowLoopback && url.protocol === 'http:' && LOOPBACK.has(url.hostname)
  return shared || local ? url.href : null
}

type Options = { userDataPath: string; proxy: () => NetworkProxySettings; allowLoopback: boolean }

const failedAt = new Map<string, number>()
const running = new Map<string, Promise<ArtifactPreviewPicture>>()
const waiting: (() => void)[] = []
let active = 0

async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (active >= MAX_AT_ONCE) {
    // The finishing capture hands its place over, so `active` stays right.
    await new Promise<void>((resolve) => waiting.push(resolve))
  } else {
    active += 1
  }
  try {
    return await work()
  } finally {
    const next = waiting.shift()
    if (next) {
      next()
    } else {
      active -= 1
    }
  }
}

const dataUrl = (picture: Buffer): string => `data:image/jpeg;base64,${picture.toString('base64')}`

async function makePicture(
  request: ArtifactPreviewPictureRequest,
  key: string,
  { userDataPath, proxy, allowLoopback }: Options
): Promise<ArtifactPreviewPicture> {
  const kept = await readArtifactPreviewPicture(userDataPath, request.slug, request.updatedAt)
  if (kept) {
    return dataUrl(kept)
  }
  const url = artifactPreviewUrl(request, allowLoopback)
  if (!url || Date.now() - (failedAt.get(key) ?? 0) < RETRY_AFTER_MS) {
    return null
  }
  const startedIn = artifactPreviewGeneration()
  const picture = await inTurn(async () =>
    // Signed out while waiting: the page no longer belongs to the account on screen.
    startedIn === artifactPreviewGeneration() ? captureArtifactPage(url, proxy()) : null
  ).catch(() => null)
  if (!picture) {
    failedAt.set(key, Date.now())
    return null
  }
  failedAt.delete(key)
  await saveArtifactPreviewPicture(userDataPath, request, picture, startedIn).catch(() => {})
  return dataUrl(picture)
}

export function artifactPreviewPicture(
  request: ArtifactPreviewPictureRequest,
  options: Options
): Promise<ArtifactPreviewPicture> {
  const key = `${request.slug}\n${request.updatedAt}`
  const existing = running.get(key)
  if (existing) {
    return existing
  }
  const picture = makePicture(request, key, options).finally(() => running.delete(key))
  running.set(key, picture)
  return picture
}
