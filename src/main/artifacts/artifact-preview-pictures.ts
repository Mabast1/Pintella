import type {
  ArtifactPreviewPicture,
  ArtifactPreviewPictureRequest
} from '../../shared/artifacts/artifact-preview-picture'
import { OCTOTEK_LOGIN_URL } from '../../shared/branding/cloud-sign-in'
import type { NetworkProxySettings } from '../../shared/network/network-proxy'
import { captureArtifactPage } from './artifact-preview-capture'
import {
  artifactPreviewState,
  readArtifactPreviewPicture,
  saveArtifactPreviewPicture
} from './artifact-preview-picture-cache'

const MAX_AT_ONCE = 2
/** A page that gave no picture is not opened again each time its card scrolls by. */
const RETRY_AFTER_MS = 10 * 60 * 1000

// Same domain as sign-in, on the login service's own share address.
const SHARE_HOST = `share.${new URL(OCTOTEK_LOGIN_URL).hostname.split('.').slice(-2).join('.')}`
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
  const shared = url.protocol === 'https:' && url.host === SHARE_HOST
  const local = allowLoopback && url.protocol === 'http:' && LOOPBACK.has(url.hostname)
  return shared || local ? url.href : null
}

type Options = { userDataPath: string; proxy: () => NetworkProxySettings; allowLoopback: boolean }

const failedAt = new Map<string, number>()
/** `wanted` counts the cards still in view; at zero a page waiting its turn is not opened. */
type Run = { wanted: number; picture: Promise<ArtifactPreviewPicture> }
const running = new Map<string, Run>()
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

const pictureKey = ({ slug, updatedAt }: ArtifactPreviewPictureRequest): string =>
  `${slug}\n${updatedAt}`

const dataUrl = (picture: Buffer): string => `data:image/jpeg;base64,${picture.toString('base64')}`

async function makePicture(
  request: ArtifactPreviewPictureRequest,
  key: string,
  { userDataPath, proxy, allowLoopback }: Options,
  startedIn: string,
  isWanted: () => boolean
): Promise<ArtifactPreviewPicture> {
  const url = artifactPreviewUrl(request, allowLoopback)
  if (!url) {
    return null
  }
  // Signed out, deleted or unshared: the page no longer belongs to the account on screen.
  const isCurrent = (): boolean => startedIn === artifactPreviewState(request.slug)
  const kept = await readArtifactPreviewPicture(userDataPath, request.slug, request.updatedAt)
  if (kept) {
    return isCurrent() ? dataUrl(kept) : null
  }
  if (Date.now() - (failedAt.get(key) ?? 0) < RETRY_AFTER_MS) {
    return null
  }
  let opened = false
  const picture = await inTurn(async () => {
    opened = isCurrent() && isWanted()
    return opened ? captureArtifactPage(url, proxy()) : null
  }).catch(() => null)
  if (!picture) {
    // A page that was never opened, or was cut short by one of those, has not failed.
    if (opened && isCurrent()) {
      failedAt.set(key, Date.now())
    }
    return null
  }
  failedAt.delete(key)
  await saveArtifactPreviewPicture(userDataPath, request, picture, startedIn).catch(() => {})
  return isCurrent() ? dataUrl(picture) : null
}

export function artifactPreviewPicture(
  request: ArtifactPreviewPictureRequest,
  options: Options
): Promise<ArtifactPreviewPicture> {
  const key = pictureKey(request)
  const startedIn = artifactPreviewState(request.slug)
  const runKey = `${startedIn}\n${key}`
  const existing = running.get(runKey)
  if (existing) {
    existing.wanted += 1
    return existing.picture
  }
  const run: Run = { wanted: 1, picture: Promise.resolve(null) }
  running.set(runKey, run)
  run.picture = makePicture(request, key, options, startedIn, () => run.wanted > 0).finally(() =>
    running.delete(runKey)
  )
  return run.picture
}

/** A card that asked has left the view. */
export function cancelArtifactPreviewPicture(request: ArtifactPreviewPictureRequest): void {
  const run = running.get(`${artifactPreviewState(request.slug)}\n${pictureKey(request)}`)
  if (run) {
    run.wanted = Math.max(0, run.wanted - 1)
  }
}
