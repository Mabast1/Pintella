// Pintella™'s own browser as a demo source: while the meetings link is up, this computer is one more
// browser a colleague can present from. Pages are offscreen windows in the default browser profile
// (so the owner's sign-ins carry over), driven by the same demo core as the Chrome extension.
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { app, BrowserWindow, nativeImage, safeStorage } from 'electron'
import {
  createDemoCore,
  HEIGHT,
  WIDTH,
  type DemoCore,
  type DemoPage
} from '../../../../octotek-cloud/demo-extension/demo-core.js'
import type { AppDemoBrowser } from '../../../shared/octotek/meeting-demos'
import { ORCA_BROWSER_GUEST_WEB_PREFERENCES } from '../../../shared/browser/guest-lifecycle/browser-guest-web-preferences'
// The browser code loads on demand through the hub, never at app startup.
import { loadBrowserHub } from '../../browser/hub/browser-hub-loader'
import { meetingsServiceUrl } from './meetings-client'
import { loadState, meetings, saveState, signedInAccount } from './meetings-session'

const FRAME_RATE = 30

let wanted = false
let core: DemoCore | null = null
type Link = { account: string; token: string; device: string }
let token: Link | null = null
const pages = new Map<number, BrowserWindow>()
/** The page a demo opens with, loaded only once the core enforces the demo's sites. */
const firstUrl = new Map<number, string>()
/** Which demo each page belongs to (popups join their opener's), so ending one closes only its own. */
const groups = new Map<number, number>()
let lastGroup = 0

function tokenPath(): string {
  return join(app.getPath('userData'), 'pintella-demo-browser.bin')
}

async function readLink(account: string): Promise<Link | null> {
  if (token?.account === account) {
    return token
  }
  try {
    const saved: unknown = JSON.parse(safeStorage.decryptString(await readFile(tokenPath())))
    if (
      saved &&
      typeof saved === 'object' &&
      'account' in saved &&
      'token' in saved &&
      'device' in saved &&
      saved.account === account &&
      typeof saved.token === 'string' &&
      typeof saved.device === 'string'
    ) {
      token = { account, token: saved.token, device: saved.device }
      return token
    }
  } catch {
    // Not paired yet on this computer, or for this account.
  }
  return null
}

// Set from sign-out start until the next sign-in, so no retry reloads the old account's link.
let signedOutFence = false
// Bumped at every sign-out: a lookup begun under an older session never hands out its link.
let session = 0
let pairing: { session: number; link: Promise<string | null> } | null = null

/** The link this app connects with; paired once per account and kept encrypted. */
function demoToken(): Promise<string | null> {
  // Overlapping first connects in one session share one pairing, so only one device is created.
  if (!pairing || pairing.session !== session) {
    const mine = {
      session,
      link: pairDemoToken(session).finally(() => {
        if (pairing === mine) {
          pairing = null
        }
      })
    }
    pairing = mine
  }
  const { session: began, link } = pairing
  // Checked per caller after the shared pairing settles: a sign-out during it must win.
  return link.then((found) => (signedOutFence || began !== session ? null : found))
}

async function pairDemoToken(began: number): Promise<string | null> {
  const stale = (): boolean => signedOutFence || began !== session
  if (stale() || !wanted || (await loadState()).demoBrowserOff) {
    return null
  }
  const account = await signedInAccount().catch(() => null)
  if (!account || stale()) {
    return null
  }
  const known = await readLink(account)
  if (known) {
    return stale() ? null : known.token
  }
  const answer = await meetings().call<{ url: string; device: string }>(
    'POST',
    '/v1/meetings/browsers'
  )
  const fresh = answer.url.split('#')[1] ?? ''
  if (stale() || !/^[\w-]+\.[\w-]+$/.test(fresh)) {
    return null
  }
  token = { account, token: fresh, device: answer.device }
  // Without OS encryption the link lives only until quit, rather than as plain text on disk.
  if (safeStorage.isEncryptionAvailable()) {
    const saving = token
    await mkdir(dirname(tokenPath()), { recursive: true })
    if (stale()) {
      return null
    }
    await writeFile(tokenPath(), safeStorage.encryptString(JSON.stringify(saving)))
  }
  return stale() ? null : fresh
}

/** Forgets this computer's link, so the next connect pairs a new device. */
export async function forgetToken(): Promise<void> {
  token = null
  await rm(tokenPath(), { force: true })
}

function page(tabId: number): BrowserWindow | null {
  const win = pages.get(tabId)
  return win && !win.isDestroyed() ? win : null
}

function contents(tabId: number): Electron.WebContents {
  const win = page(tabId)
  if (!win) {
    throw new Error('The demo page was closed')
  }
  return win.webContents
}

function offscreenOptions(partition: string): Electron.BrowserWindowConstructorOptions {
  return {
    show: false,
    width: WIDTH,
    height: HEIGHT,
    useContentSize: true,
    webPreferences: {
      ...ORCA_BROWSER_GUEST_WEB_PREFERENCES,
      partition,
      offscreen: true,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  }
}

/** Follows one page: its protocol traffic goes to the core, and pages it opens become demo pages. */
function adopt(win: BrowserWindow, partition: string, group: number): number {
  const id = win.webContents.id
  pages.set(id, win)
  groups.set(id, group)
  const wc = win.webContents
  // CDP screencasts copy from the compositor; paint events to main are not needed.
  wc.stopPainting()
  wc.setFrameRate(FRAME_RATE)
  wc.on('did-navigate', () => wc.setFrameRate(FRAME_RATE))
  wc.debugger.on('message', (_event, method, params) => core?.onEvent(id, method, params))
  // Electron words a closed page as "target closed"; the core handles closed pages where they close.
  wc.debugger.on('detach', (_event, reason) =>
    core?.onDetach(id, /target.?closed/i.test(reason) ? 'target_closed' : reason)
  )
  // A popup off the demo's sites is never opened; its first request would precede the core's checks.
  wc.setWindowOpenHandler(({ url }) =>
    core?.allows(url)
      ? { action: 'allow', overrideBrowserWindowOptions: offscreenOptions(partition) }
      : { action: 'deny' }
  )
  wc.on('did-create-window', (child) => {
    const childId = adopt(child, partition, group)
    core?.onTabCreated(childId, id)
  })
  win.once('closed', () => {
    pages.delete(id)
    firstUrl.delete(id)
    groups.delete(id)
    void core?.onTabRemoved(id)
  })
  return id
}

async function openDemo(demo: DemoPage): Promise<{ tabId: number; group: number }> {
  const { browserSessionRegistry } = await loadBrowserHub()
  const profile = browserSessionRegistry.getDefaultNewTabProfile()
  if (browserSessionRegistry.needsSessionInitialization(profile.partition)) {
    await browserSessionRegistry.ensureSessionInitialized(profile.partition, {
      readiness: 'navigation',
      waitForCookieRestore: true
    })
  }
  const win = new BrowserWindow(offscreenOptions(profile.partition))
  const group = ++lastGroup
  const tabId = adopt(win, profile.partition, group)
  if (demo.url) {
    firstUrl.set(tabId, demo.url)
  }
  void win.webContents.loadURL('about:blank').catch(() => undefined)
  return { tabId, group }
}

function loadFirstPage(tabId: number): void {
  const url = firstUrl.get(tabId)
  firstUrl.delete(tabId)
  if (url) {
    void page(tabId)
      ?.webContents.loadURL(url)
      .catch(() => undefined)
  }
}

function detachDebugger(win: BrowserWindow | null): void {
  try {
    if (win?.webContents.debugger.isAttached()) {
      win.webContents.debugger.detach()
    }
  } catch {
    // A page being closed must not stay alive over a failed detach.
  }
}

function closeDemo(demo: DemoPage): void {
  for (const [id, win] of pages) {
    if (groups.get(id) === demo.group && !win.isDestroyed()) {
      detachDebugger(win)
      win.destroy()
    }
  }
}

function fitPicture(base64: string, width: number, height: number): string {
  const picture = nativeImage.createFromBuffer(Buffer.from(base64, 'base64'))
  const size = picture.getSize()
  if (picture.isEmpty() || (size.width === width && size.height === height)) {
    return base64
  }
  return picture.resize({ width, height, quality: 'good' }).toJPEG(80).toString('base64')
}

function platformName(): string {
  return process.platform === 'darwin' ? 'Mac' : process.platform === 'win32' ? 'Windows' : 'Linux'
}

function demoCore(): DemoCore {
  core ??= createDemoCore({
    service: `${meetingsServiceUrl().replace(/^http/, 'ws')}/v1/browser/live`,
    mac: process.platform === 'darwin',
    app: true,
    name: () => `Pintella™ on ${platformName()}`,
    token: () => demoToken().catch(() => null),
    forgetToken,
    openDemo,
    prepare: () => undefined,
    navigated: () => undefined,
    ended: closeDemo,
    joined: () => undefined,
    alive: (tabId) => page(tabId) !== null,
    attach: (tabId) => contents(tabId).debugger.attach('1.3'),
    attached: loadFirstPage,
    detach: (tabId) => detachDebugger(page(tabId)),
    send: (tabId, method, params) => contents(tabId).debugger.sendCommand(method, params),
    fitPicture,
    status: () => undefined
  })
  return core
}

/** Connects the app's browser for demos while the meetings link is wanted, and lets go after. */
export function keepDemoBrowser(on: boolean): void {
  if (on === wanted) {
    if (on) {
      demoCore().reconnect()
    }
    return
  }
  wanted = on
  if (on) {
    demoCore().reconnect()
  } else {
    void core?.pause()
  }
}

/** This computer's own browser in the account's list, once it has connected. */
export async function thisAppDevice(): Promise<string | null> {
  const account = await signedInAccount().catch(() => null)
  return account ? ((await readLink(account))?.device ?? null) : null
}

/** Reads, or turns on or off, presenting from this app's browser. */
export async function appDemoBrowser(on?: boolean): Promise<AppDemoBrowser> {
  const state = await loadState()
  if (on !== undefined && on === !!state.demoBrowserOff) {
    if (on) {
      delete state.demoBrowserOff
    } else {
      state.demoBrowserOff = true
    }
    try {
      await saveState()
    } catch (error) {
      // Not saved: the next call must still see the old setting and act again.
      if (on) {
        state.demoBrowserOff = true
      } else {
        delete state.demoBrowserOff
      }
      throw error
    }
    if (on && wanted) {
      demoCore().reconnect(true)
    } else if (!on) {
      await core?.pause()
    }
  }
  return {
    on: !state.demoBrowserOff,
    profileId: (await loadBrowserHub()).browserSessionRegistry.getDefaultNewTabProfile().id
  }
}

/** Signed out (or into another account): the old account's link must not keep driving this profile. */
export async function demoBrowserSignedOut(): Promise<void> {
  signedOutFence = true
  session++
  token = null
  await core?.pause()
}

/** Signed in again: lifts the sign-out fence and reconnects if calls still want the browser. */
export function demoBrowserSignedIn(): void {
  if (!signedOutFence) {
    return
  }
  signedOutFence = false
  if (wanted) {
    demoCore().reconnect()
  }
}
