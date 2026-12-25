// Security boundary: a colleague reads knowledge with its owner's access, so only a call that works
// for the owner passes. Whom it works for is read from the host's records; anything else is refused.
import { describe, expect, it, vi } from 'vitest'
import type { BotRequestAsker } from '../../../../../shared/bots/access/bot-acts-for'

// The journal-backed turn reader is faked through `reads`; its module is never loaded here.
vi.mock('../orchestration/messaging/bot-recipient', () => ({
  creatorSession: () => ({ sessionId: null, dispatchId: null, terminalCreated: false }),
  readBotTurn: async () => {
    throw new Error('not read in this test')
  }
}))

import {
  knowledgeCallerWorksForOwner,
  type KnowledgeCallerContext,
  type KnowledgeCallerReads
} from './knowledge-owner-gate'

const CHAT = '55555555-5555-4555-8555-555555555555'
const OWNER: BotRequestAsker[] = [{ kind: 'owner' }]
const SLACK_PERSON: BotRequestAsker[] = [
  { kind: 'person', source: 'slack', userId: 'U1', workspaceId: 'T1', role: 'member' }
]
const BOT = { id: 'bot-1' }

type Turn = Awaited<ReturnType<KnowledgeCallerReads['turn']>>

function reads(over: Partial<KnowledgeCallerReads> = {}): KnowledgeCallerReads {
  return {
    ready: () => null,
    tokenCaller: (token) =>
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the gate reads only the bot's id.
      (token === 'bot-token'
        ? { kind: 'bot', bot: BOT }
        : token
          ? { kind: 'ended' }
          : { kind: 'owner' }) as ReturnType<KnowledgeCallerReads['tokenCaller']>,
    chatBot: () => BOT,
    backgroundRunBot: () => null,
    chatActsFor: () => undefined,
    worker: () => null,
    turn: async (): Promise<Turn> => ({ turn: { askers: OWNER }, triggeredBy: null }),
    ...over
  }
}

function session(sessionId = CHAT): KnowledgeCallerContext {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the gate reads the session's id, address and pane key.
  return {
    caller: { kind: 'local-cli' },
    orchestrationCaller: {
      address: `orca_session_id:${sessionId}`,
      terminalHandle: null,
      paneKey: null,
      orcaSessionId: sessionId,
      sessionId,
      workspaceId: 'w'
    }
  } as unknown as KnowledgeCallerContext
}

const TERMINAL: KnowledgeCallerContext = { caller: { kind: 'local-cli' } }

function allowed(
  context: KnowledgeCallerContext,
  over: Partial<KnowledgeCallerReads> = {},
  botToken?: string
): Promise<boolean> {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: every host read goes through `reads`.
  const withRuntime = { ...context, runtime: {} } as Parameters<
    typeof knowledgeCallerWorksForOwner
  >[1]
  return knowledgeCallerWorksForOwner({ botToken }, withRuntime, reads(over))
}

const turnFor = (turn: Turn['turn'], triggeredBy: unknown = null) => ({
  turn: async (): Promise<Turn> => ({ turn, triggeredBy })
})

describe('knowledge is only for work done for the owner', () => {
  it('lets the owner through: their terminal, their own chat, their colleague answering them', async () => {
    expect(await allowed(TERMINAL)).toBe(true)
    expect(await allowed(session(), { chatBot: () => null })).toBe(true)
    expect(await allowed(session(), {}, 'bot-token')).toBe(true)
    // The owner typing in a chat that otherwise acts for someone else is still the owner asking.
    expect(
      await allowed(session(), turnFor({ askers: SLACK_PERSON, typedByOwner: true }), 'bot-token')
    ).toBe(true)
  })

  it('refuses a colleague answering someone else, whatever the chat app', async () => {
    for (const source of ['slack', 'telegram', 'discord', 'imessage', 'orca'] as const) {
      const person: BotRequestAsker[] = [
        { kind: 'person', source, userId: 'u', workspaceId: null, role: 'member' }
      ]
      expect(await allowed(session(), turnFor({ askers: person }), 'bot-token'), source).toBe(false)
    }
    // Held to the least trusted: the owner and someone else in one turn is someone else.
    expect(await allowed(session(), turnFor({ askers: [...OWNER, ...SLACK_PERSON] }))).toBe(false)
    expect(await allowed(session(), turnFor({ askers: [{ kind: 'unknown' }] }))).toBe(false)
    expect(await allowed(session(), turnFor({ askers: OWNER, typedByAnother: true }))).toBe(false)
  })

  it('refuses a turn an outside event started, though it acts for the owner', async () => {
    const event = { source: 'webhook' }
    expect(await allowed(session(), turnFor({ askers: OWNER, origin: event }))).toBe(false)
    expect(await allowed(session(), turnFor({ askers: OWNER }, event))).toBe(false)
  })

  it('refuses when the caller cannot be placed, and never passes on an unreadable turn', async () => {
    // A colleague's token with no chat, another colleague's chat, or a token that has ended.
    expect(await allowed(TERMINAL, {}, 'bot-token')).toBe(false)
    expect(await allowed(session(), { chatBot: () => ({ id: 'bot-2' }) }, 'bot-token')).toBe(false)
    expect(await allowed(session(), {}, 'stale-token')).toBe(false)
    expect(
      await allowed(session(), {
        turn: async () => {
          throw new Error('journal unreadable')
        }
      })
    ).toBe(false)
    // A chat that is no colleague's but is recorded as someone else's (a teammate's own chat).
    expect(await allowed(session(), { chatBot: () => null, chatActsFor: () => SLACK_PERSON })).toBe(
      false
    )
  })

  it('holds a worker to the chat that started it', async () => {
    const worker = (actsFor: BotRequestAsker[] | null, chatId: string | null = CHAT) => ({
      worker: () => ({ chatId, startedFromTerminal: chatId === null, actsFor })
    })
    const terminalWorker: KnowledgeCallerContext = {
      caller: { kind: 'local-cli' },
      orchestrationCompatibilityEvidence: { terminalHandle: 'term_1' }
    }
    expect(await allowed(terminalWorker, worker(OWNER))).toBe(true)
    expect(await allowed(terminalWorker, worker(null, null))).toBe(true)
    expect(await allowed(terminalWorker, worker(SLACK_PERSON))).toBe(false)
    // Stamped for the owner, but its chat is now answering someone else.
    expect(
      await allowed(terminalWorker, { ...worker(OWNER), ...turnFor({ askers: SLACK_PERSON }) })
    ).toBe(false)
  })

  it('refuses a teammate’s device, a plugin, a paired computer’s run and an agent over a pairing', async () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the gate reads only the scope's kind.
    const teammate = { callerScope: { kind: 'bot-share' } } as KnowledgeCallerContext
    expect(await allowed(teammate)).toBe(false)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the gate reads only the caller's kind.
    const peer = { orchestrationCaller: { kind: 'peer' } } as KnowledgeCallerContext
    expect(await allowed(peer)).toBe(false)
    expect(await allowed({ plugin: { key: 'p', name: 'P' } })).toBe(false)
    expect(
      await allowed({
        caller: { kind: 'paired-device', deviceId: 'd', agent: true },
        pairedDeviceId: 'd'
      })
    ).toBe(false)
  })
})
