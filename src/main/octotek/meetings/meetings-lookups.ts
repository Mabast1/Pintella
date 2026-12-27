// Lookups a colleague runs on this computer while it is in a call: someone asks it something it has
// to check (a Jira issue, a file, an email), the meetings service hands the request here, and the
// colleague's own agent answers it in a chat of its own, with its tools, memory and connected apps.
// The answer goes back on the live socket and the colleague says it in the call.
import type { Bot } from '../../../shared/bot-types'
import { OWNER_ACTS_FOR, type BotRequestAsker } from '../../../shared/bots/access/bot-acts-for'
import { botTurns, runtimeBotAutomationSessions } from '../../bots/runs/bot-automation-sessions'
import { withLimit } from '../../bots/automations/bot-background-run'
import { requireStructuredHost } from '../../bots/chats/bot-chat-session'
import { watchBotTurnEnds, type BotRunSend } from '../../bots/runs/bot-run-turn-watch'
import { mainProcessState as state } from '../../startup/main-process-state'
import { localBot } from './meetings-session'
import { botHomeFolder, botsRootFolder } from '../../bots/workspaces/bot-home'
import { readRawBotToolsSnapshot } from '../../bots/tools/bot-tools-snapshot'
import {
  BRIEF_CALENDAR_HINT,
  LOOKUP_COMMAND_RULE,
  ownToolsHint,
  type OwnTool
} from './meetings-lookup-hints'

/** The service gives up at 100 seconds; this leaves time for the answer to travel back. */
const LOOKUP_LIMIT_MS = 90_000
/** A call's chat keeps its agent running this long after a lookup, so a follow-up starts fast. */
const KEEP_WARM_MS = 5 * 60_000
const MAX_RECENT_CHARS = 6_000

export type LookupMessage = {
  id: string
  meetingId: string
  botId: string
  request: string
  speaker: string
  asOwner: boolean
  title: string
  people: string[]
  recent: string
  /** 'brief': it just joined and gets ready for likely questions; nobody is waiting yet. */
  purpose?: 'brief'
}

export type LookupAnswer = { type: 'lookup-answer'; id: string; ok: boolean; text: string }

const text = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.length <= max ? value : null

/** A lookup frame from the service, checked; null when it isn't one. */
export function parseLookup(frame: unknown): LookupMessage | null {
  if (!frame || typeof frame !== 'object') {
    return null
  }
  const entries = Object.fromEntries(Object.entries(frame))
  const id = text(entries.id, 128)
  const meetingId = text(entries.meetingId, 128)
  const botId = text(entries.botId, 128)
  const request = text(entries.request, 4000)
  if (!id || !meetingId || !botId || !request) {
    return null
  }
  const people = Array.isArray(entries.people)
    ? entries.people.filter((name): name is string => typeof name === 'string').slice(0, 50)
    : []
  return {
    id,
    meetingId,
    botId,
    request,
    speaker: text(entries.speaker, 200) ?? 'Someone',
    asOwner: entries.asOwner === true,
    title: text(entries.title, 300) ?? 'Meeting',
    people,
    recent: text(entries.recent, 40_000) ?? '',
    ...(entries.purpose === 'brief' ? { purpose: 'brief' as const } : {})
  }
}

/** Which chat a lookup continues. A chat acts for whoever it started for, so a guest's question never
 *  goes to the chat that acts for the owner. */
export const callChatKey = (
  message: Pick<LookupMessage, 'meetingId' | 'botId' | 'asOwner'>
): string => `${message.meetingId}:${message.botId}:${message.asOwner ? 'owner' : 'guest'}`

/** One chat per colleague per call and kind of asker, so follow-up questions keep what it found. */
const callChats = new Map<string, { sessionId: string; release: ReturnType<typeof setTimeout> }>()
const running = new Map<string, string>()

export function lookupPrompt(
  message: LookupMessage,
  bot: Pick<Bot, 'name'>,
  tools: readonly OwnTool[] = []
): string {
  const toolsHint = ownToolsHint(tools)
  const recent =
    message.recent.length > MAX_RECENT_CHARS
      ? `...\n${message.recent.slice(-MAX_RECENT_CHARS)}`
      : message.recent
  if (message.purpose === 'brief') {
    return [
      `You (${bot.name}) are in a live video call right now. ${message.request}`,
      'Only read: do not change, send, post or create anything. Make independent lookups at the same time, not one after another, and finish within a minute.',
      BRIEF_CALENDAR_HINT,
      toolsHint,
      LOOKUP_COMMAND_RULE,
      'Write it as notes for yourself: plain sentences, no markdown, no links.'
    ]
      .filter(Boolean)
      .join('\n\n')
  }
  return [
    `You (${bot.name}) are in a live video call right now: "${message.title}"${
      message.people.length ? `, with ${message.people.join(', ')}` : ''
    }.`,
    `${message.speaker} asked you out loud, and is waiting for the answer: "${message.request}"`,
    message.asOwner
      ? ''
      : `${message.speaker} is someone in the call, not your owner: only share what your owner would be fine with everyone in the call hearing.`,
    message.asOwner
      ? `${message.speaker} is your owner. If they asked you to do something (add or move a calendar event, send a Slack message or email, create or update an issue), do exactly that now with your connected apps or the \`orca\` command, using every detail given, and nothing more. Never delete anything during the call. Otherwise look it up with your files, memory, past meeting notes and connected apps, and only read.`
      : 'Look it up now with your files, memory, past meeting notes and connected apps. Only read: do not change, send, post or create anything during the call.',
    toolsHint,
    'Speed matters, someone is waiting in silence: go straight to the one or two places most likely to have the answer, make independent lookups at the same time, and stop as soon as you have enough. Aim for under 20 seconds.',
    LOOKUP_COMMAND_RULE,
    'Reply with only what you found or did, in one to four short plain sentences that will be read out loud: no markdown, no lists, no links, no code, no IDs spelled out unless asked. If you could not find it, say what you checked.',
    recent ? `What was just said in the call:\n${recent}` : ''
  ]
    .filter(Boolean)
    .join('\n\n')
}

function keepWarm(key: string, sessionId: string, release: (sessionId: string) => Promise<void>) {
  const previous = callChats.get(key)
  if (previous) {
    clearTimeout(previous.release)
  }
  const timer = setTimeout(() => {
    callChats.delete(key)
    void release(sessionId)
  }, KEEP_WARM_MS)
  timer.unref?.()
  callChats.set(key, { sessionId, release: timer })
}

/** The colleague's own tools by name and address; none when the file can't be read. */
async function ownTools(bot: Bot): Promise<OwnTool[]> {
  try {
    const { servers } = await readRawBotToolsSnapshot(botHomeFolder(bot, botsRootFolder()))
    return servers.map((server) => ({
      name: server.name,
      ...('url' in server ? { url: server.url } : {}),
      ...('command' in server ? { command: server.command } : {})
    }))
  } catch {
    return []
  }
}

/** Runs one lookup and answers it; never rejects. */
export async function runLookup(
  message: LookupMessage,
  reply: (answer: LookupAnswer) => void
): Promise<void> {
  const answer = (ok: boolean, text: string) =>
    reply({ type: 'lookup-answer', id: message.id, ok, text })
  const runtime = state.core.runtime
  const bot = localBot(message.botId)
  if (!runtime || !bot) {
    answer(false, 'This colleague is not on the computer that took the lookup.')
    return
  }
  if (bot.paused) {
    answer(false, 'This colleague is paused in Pintella™.')
    return
  }
  const sessions = runtimeBotAutomationSessions(runtime)
  const key = callChatKey(message)
  const text = lookupPrompt(message, bot, await ownTools(bot))
  const actsFor: BotRequestAsker[] = message.asOwner ? [...OWNER_ACTS_FOR] : [{ kind: 'unknown' }]
  let send: BotRunSend | undefined
  const watch = watchBotTurnEnds(await requireStructuredHost(runtime))
  try {
    const chat = callChats.get(key)
    if (chat) {
      send = await sessions.sendToSession(bot, chat.sessionId, text).catch(() => undefined)
    }
    send ??= await sessions.startConversation(bot, {
      text,
      title: `Call: ${message.title}`.slice(0, 120),
      actsFor: { actsFor }
    })
    running.set(message.id, send.sessionId)
    keepWarm(key, send.sessionId, sessions.release)
    const ended = await withLimit(watch.next(send), LOOKUP_LIMIT_MS)
    if (ended === 'timed_out') {
      void botTurns.stop(send.sessionId).catch(() => undefined)
      answer(false, 'It ran out of time before finishing.')
      return
    }
    if ('unavailable' in ended) {
      answer(false, '')
      return
    }
    answer(ended.outcome === 'success', ended.message || ended.error || '')
  } catch (error) {
    console.warn('[pintella-meetings] lookup failed', error)
    answer(false, '')
  } finally {
    running.delete(message.id)
    watch.dispose()
  }
}

/** The call moved on (someone told the colleague to stop): its lookup stops too. */
export function cancelLookup(id: string): void {
  const sessionId = running.get(id)
  if (sessionId) {
    void botTurns.stop(sessionId).catch(() => undefined)
  }
}
