// The live socket to the meetings service: open while any Meetings tab is, and while signed in with a
// colleague that goes to calls, since a colleague in a call runs its lookups on this computer.
import type { MeetingLiveEvent } from '../../../shared/octotek/meetings'
import {
  bots,
  broadcast,
  freshToken,
  loadState,
  meetings,
  signedInAccount
} from './meetings-session'
import { sweepNotesSoon } from './meetings-notes'
import type { LookupAnswer } from './meetings-lookups'

const LIVE_PING_MS = 30_000
let watchers = 0
let background = false
let socket: WebSocket | null = null
let socketTimer: ReturnType<typeof setTimeout> | null = null
let reconnectDelay = 2_000
/** The colleagues the service was last told about on this socket; sent again only when it changes. */
let announced = ''

/** Keeps the socket open in the background while signed in with a colleague that has gone to calls
 *  from this computer; checked at start, on focus and when a colleague's settings are sent. */
export async function keepMeetingsLive(): Promise<void> {
  const account = await signedInAccount().catch(() => null)
  const record = account ? await loadState() : null
  const local = new Set(bots().map((bot) => bot.id))
  const next =
    !!record &&
    record.account === account &&
    Object.keys(record.profiles).some((id) => local.has(id))
  if (next !== background) {
    background = next
    follow()
  }
  // A colleague added or synced here after the socket opened: the service learns of it now, not at
  // the next reconnect, or its lookups in a call have nowhere to go.
  if (account && socket?.readyState === WebSocket.OPEN) {
    hello(socket)
  }
}

/** A window opened (true) or closed (false) a Meetings tab; live updates flow while any is open. */
export function setMeetingsWatched(on: boolean): void {
  watchers = Math.max(0, watchers + (on ? 1 : -1))
  follow()
}

function wanted(): boolean {
  return watchers > 0 || background
}

function follow(): void {
  const on = wanted()
  // Loaded on demand: the demo browser pulls in the browser code, which startup must not load.
  void import('./meetings-demo-browser')
    .then(({ keepDemoBrowser }) => keepDemoBrowser(on))
    .catch(() => undefined)
  if (wanted()) {
    void openSocket().catch((error: unknown) =>
      console.warn('[pintella-meetings] live failed', error)
    )
  } else {
    closeSocket()
  }
}

// ---- live updates ------------------------------------------------------------------------------

function closeSocket(): void {
  if (socketTimer) {
    clearTimeout(socketTimer)
    socketTimer = null
  }
  const open = socket
  socket = null
  try {
    open?.close(1000)
  } catch {
    // Already closed.
  }
}

function ping(): void {
  socketTimer = setTimeout(() => {
    try {
      socket?.send('ping')
    } catch {
      // The close handler reconnects.
    }
    ping()
  }, LIVE_PING_MS)
  socketTimer.unref?.()
}

async function openSocket(): Promise<void> {
  if (socket || !wanted() || typeof WebSocket !== 'function') {
    return
  }
  const token = await freshToken()
  if (!token || !wanted() || socket) {
    return
  }
  const live = new WebSocket(meetings().liveUrl(token))
  socket = live
  live.addEventListener('open', () => {
    reconnectDelay = 2_000
    announced = ''
    hello(live)
    ping()
  })
  live.addEventListener('message', (message) => {
    if (typeof message.data !== 'string' || message.data === 'pong') {
      return
    }
    try {
      const parsed: unknown = JSON.parse(message.data)
      if (handleLookup(live, parsed)) {
        return
      }
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: events come from our own service, signed in
      const event = parsed as MeetingLiveEvent
      broadcast(event)
      if (event.type === 'meeting' && event.meeting.state === 'ready') {
        sweepNotesSoon([event.meeting])
      }
    } catch {
      // Not ours.
    }
  })
  live.addEventListener('close', () => {
    if (socket !== live) {
      return
    }
    closeSocket()
    if (wanted()) {
      const timer = setTimeout(() => void openSocket(), reconnectDelay)
      timer.unref?.()
      reconnectDelay = Math.min(reconnectDelay * 2, 60_000)
    }
  })
}

// ---- lookups ------------------------------------------------------------------------------------

/** Tells the service which colleagues live on this computer, so their lookups come here. */
function hello(live: WebSocket): void {
  const ids = bots()
    .filter((bot) => !bot.shareViewer)
    .map((bot) => bot.id)
  const frame = JSON.stringify({ type: 'hello', bots: ids })
  if (frame === announced) {
    return
  }
  try {
    live.send(frame)
    announced = frame
  } catch {
    // The close handler reconnects and says hello again.
  }
}

/** Runs a lookup or its cancel; false when the frame is something else. */
function handleLookup(live: WebSocket, frame: unknown): boolean {
  if (!frame || typeof frame !== 'object' || !('type' in frame)) {
    return false
  }
  if (frame.type === 'lookup-cancel' && 'id' in frame && typeof frame.id === 'string') {
    const id = frame.id
    void import('./meetings-lookups').then(({ cancelLookup }) => cancelLookup(id))
    return true
  }
  if (frame.type !== 'lookup') {
    return false
  }
  const reply = (answer: LookupAnswer) => {
    try {
      live.send(JSON.stringify(answer))
    } catch {
      // The socket closed; the service answers the call itself after its time limit.
    }
  }
  void import('./meetings-lookups')
    .then(({ parseLookup, runLookup }) => {
      const message = parseLookup(frame)
      return message ? runLookup(message, reply) : undefined
    })
    .catch((error: unknown) => console.warn('[pintella-meetings] lookup failed', error))
  return true
}
