import { session, type BrowserWindow, type NativeImage, type Session } from 'electron'
import type { NetworkProxySettings } from '../../shared/network/network-proxy'
import { openHiddenHelperWindow } from '../browser/hidden-helper-window'
import { applyProxySettingsToSession } from '../network/proxy-settings'
import { looksBlank } from '../plugins/view/plugin-view-capture'

const VIEWPORT = { width: 1200, height: 750 }
const PICTURE_WIDTH = 800
const JPEG_QUALITY = 82
const LOAD_TIMEOUT_MS = 12_000
/** Fonts, charts and entrance animations finish within this for most pages. */
const SETTLE_MS = 700
const BLANK_RETRIES = 4

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

let previewSession: Session | null = null

/** Its own in-memory session: shared pages never see the browser's cookies or sign-ins. */
function isolatedSession(): Session {
  if (!previewSession) {
    previewSession = session.fromPartition('pintella-artifact-previews', { cache: false })
    previewSession.setPermissionRequestHandler((_contents, _permission, callback) =>
      callback(false)
    )
    previewSession.setPermissionCheckHandler(() => false)
    previewSession.on('will-download', (event) => event.preventDefault())
  }
  return previewSession
}

function confine(window: BrowserWindow): void {
  const { webContents } = window
  webContents.setAudioMuted(true)
  webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  webContents.on('will-navigate', (event) => event.preventDefault())
  // The share service answers directly, so a redirect could only lead away from the checked address.
  webContents.on('will-redirect', (event) => {
    if (event.isMainFrame) {
      event.preventDefault()
    }
  })
}

async function loadPage(window: BrowserWindow, url: string): Promise<boolean> {
  let status = 0
  window.webContents.on('did-navigate', (_event, _url, code) => {
    status = code
  })
  await Promise.race([window.loadURL(url).catch(() => {}), sleep(LOAD_TIMEOUT_MS)])
  // A slow image or font can hold the load open; what is drawn by then still makes a picture.
  return status >= 200 && status < 300
}

async function grab(window: BrowserWindow): Promise<NativeImage | null> {
  for (let attempt = 0; attempt < BLANK_RETRIES; attempt += 1) {
    await sleep(SETTLE_MS)
    if (window.isDestroyed()) {
      return null
    }
    const image = await window.webContents.capturePage()
    if (!image.isEmpty()) {
      const picture = image.resize({ width: PICTURE_WIDTH, quality: 'best' })
      if (!looksBlank(picture.toBitmap())) {
        return picture
      }
    }
  }
  return null
}

/** Opens the page unseen and returns a JPEG of its first screen, or null when there is nothing to show. */
export async function captureArtifactPage(
  url: string,
  proxy: NetworkProxySettings
): Promise<Buffer | null> {
  const isolated = isolatedSession()
  await applyProxySettingsToSession(isolated, proxy, { probeUrl: url })
  const window = openHiddenHelperWindow(isolated, {
    ...VIEWPORT,
    useContentSize: true,
    // Why offscreen: a hidden window paints nothing to capture on some systems.
    webPreferences: { offscreen: true, disableDialogs: true, webgl: false }
  })
  try {
    confine(window)
    if (!(await loadPage(window, url))) {
      return null
    }
    return (await grab(window))?.toJPEG(JPEG_QUALITY) ?? null
  } finally {
    if (!window.isDestroyed()) {
      window.destroy()
    }
  }
}
