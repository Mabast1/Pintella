// Lookups a colleague runs during a call on its owner's computer, where it has its own files, memory
// and connected apps. The object asks the newest connected desktop that has the colleague, over that
// desktop's live socket, and waits for the answer it sends back on the same socket.
import type { DesktopLookup, LookupRequest } from './voice'

/** A lookup that runs longer than this is answered as unfinished; the call has moved on. */
export const LOOKUP_LIMIT_MS = 100_000

export type DesktopSocketAttachment = { kind: 'desktop'; bots?: string[]; at?: number }

export type DesktopSocket = {
  attachment: DesktopSocketAttachment | null
  send: (frame: string) => void
}

type Waiting = { resolve: (text: string) => void; reject: (error: Error) => void }

export class DesktopLookups {
  private readonly waiting = new Map<string, Waiting>()

  constructor(
    private readonly sockets: () => DesktopSocket[],
    private readonly randomId: () => string
  ) {}

  /** The newest desktop that said it has this colleague, or null. */
  private socketFor(botId: string): DesktopSocket | null {
    let best: DesktopSocket | null = null
    for (const socket of this.sockets()) {
      const attachment = socket.attachment
      if (
        attachment?.bots?.includes(botId) &&
        (attachment.at ?? 0) >= (best?.attachment?.at ?? -1)
      ) {
        best = socket
      }
    }
    return best
  }

  lookupFor(botId: string): DesktopLookup | null {
    if (!this.socketFor(botId)) {
      return null
    }
    return (request, signal) => this.ask(request, signal)
  }

  private ask(request: LookupRequest, signal: AbortSignal): Promise<string> {
    const socket = this.socketFor(request.botId)
    if (!socket) {
      return Promise.resolve(
        "Your owner's computer just went offline, so the lookup can't run now."
      )
    }
    const id = this.randomId()
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.cancel(id, socket)
        resolve('The lookup is taking too long. Say you will finish it after the call.')
      }, LOOKUP_LIMIT_MS)
      const done = () => {
        clearTimeout(timer)
        this.waiting.delete(id)
        signal.removeEventListener('abort', onAbort)
      }
      const onAbort = () => {
        done()
        this.cancel(id, socket)
        reject(new Error('aborted'))
      }
      signal.addEventListener('abort', onAbort)
      this.waiting.set(id, {
        resolve: (text) => {
          done()
          resolve(text)
        },
        reject: (error) => {
          done()
          reject(error)
        }
      })
      try {
        socket.send(JSON.stringify({ type: 'lookup', id, ...request }))
      } catch {
        done()
        resolve("Your owner's computer couldn't be reached, so the lookup can't run now.")
      }
    })
  }

  /** Stops a lookup on the desktop that took it, even if another now takes new ones. */
  private cancel(id: string, socket: DesktopSocket): void {
    this.waiting.delete(id)
    try {
      socket.send(JSON.stringify({ type: 'lookup-cancel', id }))
    } catch {
      // Gone already; its answer is ignored.
    }
  }

  /** A desktop's answer; one for a lookup nobody waits on any more is dropped. */
  answered(id: string, ok: boolean, text: string): void {
    const waiting = this.waiting.get(id)
    if (!waiting) {
      return
    }
    const trimmed = text.trim().slice(0, 8000)
    waiting.resolve(
      ok && trimmed
        ? trimmed
        : `The lookup on your owner's computer didn't finish${trimmed ? `: ${trimmed}` : '.'}`
    )
  }
}

/** A desktop's message on its live socket, or null when it isn't one we know. */
export function desktopMessage(
  raw: unknown
):
  | { type: 'hello'; bots: string[] }
  | { type: 'lookup-answer'; id: string; ok: boolean; text: string }
  | null {
  if (typeof raw !== 'string' || raw.length > 64_000) {
    return null
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') {
    return null
  }
  const message = parsed as Record<string, unknown>
  if (message.type === 'hello' && Array.isArray(message.bots)) {
    const bots = message.bots
      .filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 128)
      .slice(0, 200)
    return { type: 'hello', bots }
  }
  if (
    message.type === 'lookup-answer' &&
    typeof message.id === 'string' &&
    typeof message.text === 'string'
  ) {
    return { type: 'lookup-answer', id: message.id, ok: message.ok === true, text: message.text }
  }
  return null
}
