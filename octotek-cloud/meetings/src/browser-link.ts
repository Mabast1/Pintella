// The owner's own browser, connected through the Pintella™ demo extension. A colleague that shows a
// browser scene drives one tab there: the extension streams that tab's pixels and a map of what is
// on it, and does what the colleague asks (click, type, scroll, open) only inside that tab. Frames
// pass straight through to the Stage page; nothing of the page is kept except the last map.

/** A part of the page the colleague can point at or use; its box is in tab pixels (1280x720, the whole shared screen). */
export type BrowserElement = {
  id: string
  role: string
  name: string
  x: number
  y: number
  w: number
  h: number
  /** Partly out of sight (cut by the window edge, a panel or a sticky bar). */
  cut?: boolean
  /** For players: the area really in sight, in Stage pixels. */
  seen?: number
  /** Its name is a hidden label (for screen readers or a tooltip), not words printed on screen. */
  unlabeled?: boolean
}

/** What the tab shows now, as the extension last reported it. */
export type BrowserPage = {
  url: string
  title: string
  elements: BrowserElement[]
  /** The words in view, with secrets already hidden by the extension. */
  text: string
  /** Embedded frames in view (their insides aren't listed). */
  frames?: number
  /** A dialog that is open over the page. */
  dialog?: string
  /** Whether the page itself can scroll further up or down. */
  more?: { up: boolean; down: boolean }
  /** Set when the last navigation was stopped because the site isn't allowed. */
  blocked?: string
  at: number
}

export type BrowserAction =
  | { action: 'look' }
  | { action: 'reveal'; el: string }
  | { action: 'click'; el: string }
  /** A spot in the colleague's latest screenshot, in its pixels (turned into a 'spot' to send). */
  | { action: 'click_at'; x: number; y: number }
  /** A spot as fractions of the tab's view, as the extension takes it. */
  | { action: 'spot'; fx: number; fy: number }
  | { action: 'type'; el: string; text: string; submit?: boolean }
  | { action: 'scroll'; d: number; axis: 'x' | 'y'; el?: string }
  | { action: 'hover'; el: string }
  | { action: 'choose'; el: string; text: string }
  | { action: 'open'; url: string }
  | { action: 'back' }
  | { action: 'press'; key: BrowserKey }
  /** A video or audio player, through the media itself: no hunting for its buttons. */
  | { action: 'media'; control: MediaControl; el?: string; seconds?: number }

export const MEDIA_CONTROLS = ['play', 'pause', 'seek', 'mute', 'unmute'] as const
export type MediaControl = (typeof MEDIA_CONTROLS)[number]

export const BROWSER_KEYS = [
  'Enter',
  'Escape',
  'Tab',
  'ArrowDown',
  'ArrowUp',
  'ArrowLeft',
  'ArrowRight',
  'PageDown',
  'PageUp',
  'Home',
  'End',
  'Space',
  'Backspace'
] as const
export type BrowserKey = (typeof BROWSER_KEYS)[number]

/** What one demo asks of the extension: which colleague, where to start, where it may go. */
export type BrowserDemo = {
  meetingId: string
  botId: string
  url: string
  allow: string[]
  /** The colleague's name and color, for the tab group the user sees. */
  name: string
  color: string
}

export type BrowserAttachment = {
  kind: 'browser'
  device: string
  /** "Chrome on Mac": what the extension calls itself, shown to the owner. */
  name?: string
  /** The Pintella™ app's own browser rather than the Chrome extension. */
  app?: boolean
  /** The owner picked this browser for demos. */
  preferred?: boolean
  /** `meetingId:botId` of demos running here; kept on the socket so it survives hibernation. */
  demos?: string[]
  at?: number
}

export type BrowserSocket = {
  attachment: BrowserAttachment | null
  send: (frame: string) => void
  /** Saves a changed attachment on the socket. */
  keep?: (attachment: BrowserAttachment) => void
}

/** A JPEG of the tab's view (secrets blurred), base64, with its size in pixels. */
export type BrowserShot = { data: string; w: number; h: number }
export type BrowserResult = { ok: boolean; text: string; page?: BrowserPage; shot?: BrowserShot }

/** Tab size the extension sets, matching the Stage card so a pixel there is a pixel here. */
export const TAB_WIDTH = 1280
export const TAB_HEIGHT = 720
export const ACT_LIMIT_MS = 15_000
const MAX_ELEMENTS = 250
const MAX_SHOT_CHARS = 900_000
const MAX_TEXT = 4_000
const MAX_FRAME_BYTES = 700_000
const MAX_HEADER_BYTES = 512

type Waiting = { resolve: (result: BrowserResult) => void }

export class BrowserLink {
  private readonly waiting = new Map<string, Waiting>()

  constructor(
    private readonly sockets: () => BrowserSocket[],
    private readonly randomId: () => string
  ) {}

  /**
   * Where a demo runs: the one it started in while that is still connected; otherwise the one the
   * owner picked, then the app's own browser (sharp, fixed size, Chrome left alone), then the newest.
   */
  socket(meetingId?: string, botId?: string): BrowserSocket | null {
    const sockets = this.sockets()
    const key = meetingId && botId ? `${meetingId}:${botId}` : null
    const same = key && sockets.find((socket) => socket.attachment?.demos?.includes(key))
    if (same) {
      return same
    }
    let best: BrowserSocket | null = null
    const rank = (socket: BrowserSocket | null) =>
      socket
        ? (socket.attachment?.preferred ? 2e15 : 0) +
          (socket.attachment?.app ? 1e15 : 0) +
          (socket.attachment?.at ?? 0)
        : -1
    for (const socket of sockets) {
      if (rank(socket) >= rank(best)) {
        best = socket
      }
    }
    return best
  }

  connected(): boolean {
    return this.socket() !== null
  }

  start(demo: BrowserDemo): boolean {
    const key = `${demo.meetingId}:${demo.botId}`
    const socket = this.socket(demo.meetingId, demo.botId)
    const sent = this.post(socket, { type: 'demo-start', ...demo })
    if (sent && socket?.attachment) {
      this.release(demo.meetingId, demo.botId, socket)
      socket.attachment = {
        ...socket.attachment,
        demos: [...(socket.attachment.demos ?? []), key].slice(-20)
      }
      socket.keep?.(socket.attachment)
    }
    return sent
  }

  stop(meetingId: string, botId: string): void {
    this.post(this.socket(meetingId, botId), { type: 'demo-stop', meetingId, botId })
    this.release(meetingId, botId)
  }

  /** The demo ended (stopped, or its tab closed): its next start picks a browser afresh. */
  release(meetingId: string, botId: string, except?: BrowserSocket): void {
    const key = `${meetingId}:${botId}`
    for (const socket of this.sockets()) {
      const demos = socket.attachment?.demos
      if (socket !== except && socket.attachment && demos?.includes(key)) {
        socket.attachment = { ...socket.attachment, demos: demos.filter((entry) => entry !== key) }
        socket.keep?.(socket.attachment)
      }
    }
  }

  private post(socket: BrowserSocket | null, frame: Record<string, unknown>): boolean {
    if (!socket) {
      return false
    }
    try {
      socket.send(JSON.stringify(frame))
      return true
    } catch {
      return false
    }
  }

  /** Asks the tab to do one thing; resolves with what happened, never throws. */
  act(meetingId: string, botId: string, action: BrowserAction): Promise<BrowserResult> {
    const socket = this.socket(meetingId, botId)
    if (!socket) {
      return Promise.resolve({ ok: false, text: NOT_CONNECTED })
    }
    const id = this.randomId()
    return new Promise<BrowserResult>((resolve) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id)
        resolve({ ok: false, text: 'The browser did not answer in time.' })
      }, ACT_LIMIT_MS)
      this.waiting.set(id, {
        resolve: (result) => {
          clearTimeout(timer)
          this.waiting.delete(id)
          resolve(result)
        }
      })
      try {
        socket.send(JSON.stringify({ type: 'act', id, meetingId, botId, ...action }))
      } catch {
        this.waiting.get(id)?.resolve({ ok: false, text: NOT_CONNECTED })
      }
    })
  }

  answered(id: string, ok: boolean, text: string, page?: BrowserPage, shot?: BrowserShot): void {
    this.waiting.get(id)?.resolve({
      ok,
      text: text.slice(0, 600),
      ...(page ? { page } : {}),
      ...(shot ? { shot } : {})
    })
  }
}

export const NOT_CONNECTED =
  "No browser is connected. Your owner can connect one from the colleague's Meetings tab with the Pintella™ demo extension."

/** The sites a demo may visit: its start site (and its subdomains) plus any the owner added. */
export function allowedHosts(startUrl: string, extra: readonly string[] = []): string[] {
  const hosts = new Set<string>()
  const add = (raw: string) => {
    const host = raw
      .trim()
      .toLowerCase()
      .replace(/^\*\./, '')
      .replace(/^www\./, '')
    if (
      /^[a-z0-9.-]{1,253}(:\d{1,5})?$/.test(host) &&
      host.includes('.') !== host.startsWith('.')
    ) {
      hosts.add(host)
    } else if (/^localhost(:\d{1,5})?$/.test(host)) {
      hosts.add(host)
    }
  }
  try {
    add(new URL(startUrl).host)
  } catch {
    // No start site: only the extras.
  }
  extra.slice(0, 20).forEach(add)
  return [...hosts]
}

/** Whether a page address is one the demo may open. */
export function hostAllowed(url: string, allow: readonly string[]): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return false
  }
  const host = parsed.host.toLowerCase().replace(/^www\./, '')
  return allow.some((entry) => host === entry || host.endsWith(`.${entry}`))
}

/** An address a colleague may start a demo at: http(s), no credentials in it. */
export function demoUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 2000) {
    return null
  }
  try {
    const url = new URL(raw.trim())
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password
      ? url.toString()
      : null
  } catch {
    return null
  }
}

/**
 * Buttons and links whose words say they change something real (money, messages, data). The
 * colleague may point at them but the extension never presses them for it. The extension carries
 * the same list; this copy lets the worker refuse before asking.
 */
export const RISKY_WORDS =
  /\b(delete|remove|destroy|erase|wipe|send|pay|purchase|buy|checkout|check out|place order|order now|subscribe|unsubscribe|submit|publish|post|transfer|withdraw|confirm|approve|merge|deploy|deactivate|disable|archive|revoke|sign out|log out|logout|cancel (?:plan|subscription|account))\b/i

export function isRiskyLabel(name: string): boolean {
  return RISKY_WORDS.test(name)
}

function clampNumber(value: unknown, min: number, max: number): number | null {
  const number = Number(value)
  return Number.isFinite(number) ? Math.max(min, Math.min(max, Math.round(number))) : null
}

function shortText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : ''
}

/** A page report from the extension, checked; null when it isn't one. */
export function parsePage(raw: unknown, now: number): BrowserPage | null {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const input = raw as Record<string, unknown>
  const url = demoUrl(input.url) ?? (input.url === 'about:blank' ? 'about:blank' : null)
  if (!url) {
    return null
  }
  const elements: BrowserElement[] = []
  const seen = new Set<string>()
  if (Array.isArray(input.elements)) {
    for (const entry of input.elements.slice(0, MAX_ELEMENTS)) {
      const item = entry as Record<string, unknown> | null
      const id = typeof item?.id === 'string' && /^e\d{1,5}$/.test(item.id) ? item.id : null
      const x = clampNumber(item?.x, -TAB_WIDTH, TAB_WIDTH * 2)
      const y = clampNumber(item?.y, -TAB_HEIGHT, TAB_HEIGHT * 2)
      const w = clampNumber(item?.w, 0, TAB_WIDTH * 2)
      const h = clampNumber(item?.h, 0, TAB_HEIGHT * 2)
      if (!id || seen.has(id) || x === null || y === null || w === null || h === null) {
        continue
      }
      seen.add(id)
      elements.push({
        id,
        role: shortText(item?.role, 24) || 'item',
        name: shortText(item?.name, 90),
        x,
        y,
        w,
        h,
        ...(item?.cut === true ? { cut: true } : {}),
        ...(typeof item?.seen === 'number' && Number.isFinite(item.seen) && item.seen >= 0
          ? { seen: Math.round(item.seen) }
          : {}),
        ...(item?.unlabeled === true ? { unlabeled: true } : {})
      })
    }
  }
  const blocked = shortText(input.blocked, 200)
  const frames = clampNumber(input.frames, 0, 50)
  const dialog = shortText(input.dialog, 80)
  const scroll = input.scroll as { up?: unknown; down?: unknown } | undefined
  return {
    url,
    title: shortText(input.title, 160),
    elements,
    ...(frames ? { frames } : {}),
    ...(dialog ? { dialog } : {}),
    ...(scroll && typeof scroll === 'object'
      ? { more: { up: scroll.up === true, down: scroll.down === true } }
      : {}),
    text: typeof input.text === 'string' ? input.text.slice(0, MAX_TEXT) : '',
    ...(blocked ? { blocked } : {}),
    at: now
  }
}

/** The page as the colleague reads it before it talks or acts. */
export function describePage(page: BrowserPage | null | undefined): string {
  if (!page) {
    return 'The browser tab has not reported anything yet.'
  }
  const inView = page.elements.filter(
    (element) =>
      element.x + element.w > 0 &&
      element.y + element.h > 0 &&
      element.x < TAB_WIDTH &&
      element.y < TAB_HEIGHT
  )
  const lines = inView.map((element) => {
    const where = `${Math.round(((element.x + element.w / 2) / TAB_WIDTH) * 100)}%,${Math.round(((element.y + element.h / 2) / TAB_HEIGHT) * 100)}%`
    const risky = isRiskyLabel(element.name) ? ' (changes something real: point only)' : ''
    const cut = element.cut ? ' (partly out of view)' : ''
    // A hidden label (for screen readers or a tooltip) is not shown at all: nobody in the call can
    // read it, so the colleague can't quote it either. The screenshot shows what the part is.
    const name = !element.unlabeled
      ? `"${element.name}"`
      : / icon$/i.test(element.name)
        ? `(${element.name}, no words on screen)`
        : '(no words on screen: see the screenshot)'
    return `${element.id} ${element.role} ${name} at ${where}${cut}${risky}`
  })
  const more = page.more
    ? [page.more.up ? 'up' : '', page.more.down ? 'down' : ''].filter(Boolean).join(' and ')
    : ''
  return [
    `Browser tab: ${page.title || '(untitled)'} - ${page.url}`,
    page.blocked ? `Last navigation was stopped: ${page.blocked}` : '',
    page.dialog
      ? `A dialog is open over the page: "${page.dialog}". Deal with it before the page behind it.`
      : '',
    page.frames
      ? `It has ${page.frames} embedded frame(s) (like a video player or form) whose insides aren't listed: use the screenshot and click_at there.`
      : '',
    more ? `The page continues further ${more}.` : '',
    lines.length
      ? `Parts in view you can point at or use:\n${lines.join('\n')}`
      : 'Nothing to point at in view.',
    page.text ? `Readable on screen now:\n${page.text.slice(0, 2500)}` : ''
  ]
    .filter(Boolean)
    .join('\n')
}

/** The element boxes the Stage page lays over the picture, so cues can aim at them. */
export function pageForStage(page: BrowserPage): {
  type: 'browser-page'
  url: string
  title: string
  elements: Pick<BrowserElement, 'id' | 'x' | 'y' | 'w' | 'h'>[]
} {
  return {
    type: 'browser-page',
    url: page.url,
    title: page.title,
    elements: page.elements.map(({ id, x, y, w, h }) => ({ id, x, y, w, h }))
  }
}

/**
 * A frame from the extension: 4 bytes of header length, a small JSON header, then a JPEG. It is
 * forwarded untouched; this only checks it is what it says, so nothing else reaches a Stage.
 */
export function checkFrame(data: ArrayBuffer): { meetingId: string; botId: string } | null {
  if (data.byteLength < 8 || data.byteLength > MAX_FRAME_BYTES) {
    return null
  }
  const view = new DataView(data)
  const headerLength = view.getUint32(0)
  if (
    headerLength < 2 ||
    headerLength > MAX_HEADER_BYTES ||
    4 + headerLength + 4 > data.byteLength
  ) {
    return null
  }
  const bytes = new Uint8Array(data)
  const image = 4 + headerLength
  if (bytes[image] !== 0xff || bytes[image + 1] !== 0xd8) {
    return null
  }
  try {
    const header = JSON.parse(new TextDecoder().decode(bytes.subarray(4, image))) as Record<
      string,
      unknown
    >
    const meetingId = typeof header.m === 'string' ? header.m : ''
    const botId = typeof header.b === 'string' ? header.b : ''
    return header.type === 'frame' && meetingId && botId ? { meetingId, botId } : null
  } catch {
    return null
  }
}

/** A text message from the extension, or null when it isn't one we know. */
export function browserMessage(
  raw: string,
  now: number
):
  | { type: 'hello'; name: string; app: boolean }
  | { type: 'page'; meetingId: string; botId: string; page: BrowserPage }
  | {
      type: 'act-result'
      id: string
      ok: boolean
      text: string
      page?: BrowserPage
      shot?: BrowserShot
    }
  | { type: 'demo-ended'; meetingId: string; botId: string; reason: string }
  | null {
  if (raw.length > MAX_SHOT_CHARS + 96_000) {
    return null
  }
  let message: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') {
      return null
    }
    message = parsed as Record<string, unknown>
  } catch {
    return null
  }
  const meetingId = typeof message.meetingId === 'string' ? message.meetingId.slice(0, 100) : ''
  const botId = typeof message.botId === 'string' ? message.botId.slice(0, 128) : ''
  switch (message.type) {
    case 'hello':
      return {
        type: 'hello',
        name: shortText(message.name, 60) || 'Browser',
        app: message.app === true
      }
    case 'page': {
      const page = parsePage(message.page, now)
      return page && meetingId && botId ? { type: 'page', meetingId, botId, page } : null
    }
    case 'act-result': {
      if (typeof message.id !== 'string') {
        return null
      }
      const page = message.page ? parsePage(message.page, now) : null
      const shot = parseShot(message)
      return {
        type: 'act-result',
        id: message.id,
        ok: message.ok === true,
        text: shortText(message.text, 600),
        ...(page ? { page } : {}),
        ...(shot ? { shot } : {})
      }
    }
    case 'demo-ended':
      return meetingId && botId
        ? { type: 'demo-ended', meetingId, botId, reason: shortText(message.reason, 200) }
        : null
    default:
      return null
  }
}

/** A screenshot sent with a step's result: a base64 JPEG of a sane size, or nothing. */
function parseShot(message: Record<string, unknown>): BrowserShot | null {
  const data = message.shot
  const w = clampNumber(message.shotW, 64, TAB_WIDTH)
  const h = clampNumber(message.shotH, 64, TAB_HEIGHT)
  if (
    typeof data !== 'string' ||
    data.length > MAX_SHOT_CHARS ||
    !data.startsWith('/9j/') ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(data) ||
    w === null ||
    h === null
  ) {
    return null
  }
  return { data, w: Math.round(w), h: Math.round(h) }
}

/** The colleague's browser request (from its tool), checked; a string says what is wrong. */
export function parseBrowserAction(raw: unknown): BrowserAction | string {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const el =
    typeof input.element === 'string' && /^e\d{1,5}$/.test(input.element) ? input.element : null
  switch (input.action) {
    case 'look':
      return { action: 'look' }
    case 'click':
      return el ? { action: 'click', el } : 'Say which element to click, like e12.'
    case 'click_at': {
      const x = typeof input.x === 'number' && Number.isFinite(input.x) ? input.x : null
      const y = typeof input.y === 'number' && Number.isFinite(input.y) ? input.y : null
      return x !== null && y !== null && x >= 0 && y >= 0 && x <= TAB_WIDTH && y <= TAB_HEIGHT
        ? { action: 'click_at', x, y }
        : 'Give x and y: the pixel in the latest screenshot to click.'
    }
    case 'type': {
      const text = typeof input.text === 'string' ? input.text.slice(0, 300) : ''
      return el && text
        ? { action: 'type', el, text, ...(input.submit === true ? { submit: true } : {}) }
        : 'Say which field (like e12) and the text to type.'
    }
    case 'scroll': {
      const axis = input.direction === 'left' || input.direction === 'right' ? 'x' : 'y'
      const sign = input.direction === 'up' || input.direction === 'left' ? -1 : 1
      const amount = input.amount === 'little' ? 200 : input.amount === 'page' ? 640 : 380
      // With a part named, the panel holding it scrolls (a sidebar, a list, a row), not the page.
      return { action: 'scroll', d: sign * amount, axis, ...(el ? { el } : {}) }
    }
    case 'show':
      return el ? { action: 'reveal', el } : 'Say which part to bring into view, like e12.'
    case 'hover':
      return el ? { action: 'hover', el } : 'Say which part to rest the pointer on, like e12.'
    case 'choose': {
      const text = typeof input.text === 'string' ? input.text.slice(0, 120) : ''
      return el && text
        ? { action: 'choose', el, text }
        : 'Say which list box (like e12) and the option to choose, as text.'
    }
    case 'open': {
      const url = demoUrl(input.url)
      return url ? { action: 'open', url } : 'Give a full http or https address to open.'
    }
    case 'back':
      return { action: 'back' }
    case 'press': {
      const key = BROWSER_KEYS.find((entry) => entry === input.key)
      return key ? { action: 'press', key } : `Key must be one of ${BROWSER_KEYS.join(', ')}.`
    }
    case 'media': {
      const control = MEDIA_CONTROLS.find((entry) => entry === input.control)
      if (!control) {
        return `Say what to do with the video: ${MEDIA_CONTROLS.join(', ')}.`
      }
      const seconds =
        typeof input.seconds === 'number' && Number.isFinite(input.seconds) && input.seconds >= 0
          ? Math.min(input.seconds, 86_400)
          : null
      if (control === 'seek' && seconds === null) {
        return 'seek: give seconds from the start, like 95.'
      }
      return {
        action: 'media',
        control,
        ...(el ? { el } : {}),
        ...(control === 'seek' ? { seconds: seconds! } : {})
      }
    }
    default:
      return 'Unknown action.'
  }
}
