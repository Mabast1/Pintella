// OctoTEK: knowledge is read with the signed-in owner's access, so a colleague may use it only while
// working for that owner. Whom a call works for comes from the host's own records (the caller the
// dispatch verified, the chat's acting-for record, the running turn), never from what the call says.
import type { Bot } from '../../../../../shared/bot-types'
import { actsForOwner, type BotRequestAsker } from '../../../../../shared/bots/access/bot-acts-for'
import { isOrcaSessionId } from '../../../../../shared/agent-session/identity/orca-session-address'
import { botOfToken, type BotTokenCaller } from '../../../../bots/access/bot-of-caller'
import { readBotConversationActsFor } from '../../../../bots/access/bot-conversation-acts-for'
import { turnActsForOwner, type BotActingTurn } from '../../../../bots/access/bot-request-asker'
import { botOfSession } from '../../../../bots/chats/bot-session-tabs'
import { sessionCallerOf } from '../../../orchestration/addressing/orchestration-caller-identity'
import { orchestrationDbClassLoading } from '../../../orchestration/db/orchestration-db-class'
import { canonicalOrcaSessionId } from '../../../orchestration/addressing/session-lineage/canonical-orca-session-id'
import type { OrcaRuntimeService } from '../../../orca-runtime'
import { isAgentRpcCaller } from '../../callers/rpc-caller-identity'
import type { RpcContext } from '../../core'
import { creatorSession, readBotTurn } from '../orchestration/messaging/bot-recipient'

export type KnowledgeCallerContext = Pick<
  RpcContext,
  | 'caller'
  | 'callerScope'
  | 'pairedDeviceId'
  | 'plugin'
  | 'orchestrationCaller'
  | 'orchestrationCompatibilityEvidence'
>

type ActingTurn = Pick<BotActingTurn, 'askers' | 'typedByOwner' | 'typedByAnother' | 'origin'>

/** What the gate reads from the host; faked in its test. */
export type KnowledgeCallerReads = {
  /** Waits until the host can read its orchestration records; null when it already can. */
  ready: () => Promise<unknown> | null
  tokenCaller: (botToken: string | undefined, pairedDeviceId: string | undefined) => BotTokenCaller
  /** The colleague whose chat a session is; null for any other session. */
  chatBot: (sessionId: string) => Pick<Bot, 'id'> | null
  /** The colleague whose own background run (look around, tidy up) a session is. */
  backgroundRunBot: (sessionId: string) => string | null
  /** Whom a chat acts for, as recorded when it started; undefined when nothing was recorded. */
  chatActsFor: (sessionId: string) => readonly BotRequestAsker[] | undefined
  /** The worker a terminal or session is: the chat that started its line, and its acting-for stamp. */
  worker: (
    handle: string,
    paneKey: string | null
  ) => {
    chatId: string | null
    startedFromTerminal: boolean
    actsFor: readonly BotRequestAsker[] | null
  } | null
  turn: (sessionId: string) => Promise<{ turn: ActingTurn; triggeredBy: unknown }>
}

function stampedActsFor(stamp: string): BotRequestAsker[] {
  try {
    const parsed: unknown = JSON.parse(stamp)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the Dispatch insert writes it, copied from an acts-for record
    return Array.isArray(parsed) ? (parsed as BotRequestAsker[]) : [{ kind: 'unknown' }]
  } catch {
    return [{ kind: 'unknown' }]
  }
}

function hostReads(runtime: OrcaRuntimeService): KnowledgeCallerReads {
  return {
    ready: orchestrationDbClassLoading,
    tokenCaller: (botToken, pairedDeviceId) => botOfToken(runtime, botToken, pairedDeviceId),
    chatBot: (sessionId) => botOfSession(runtime.parts.bots.records, sessionId),
    backgroundRunBot: (sessionId) =>
      runtime.parts.bots.lookAround.botOfLook(sessionId) ??
      runtime.parts.bots.lookAround.botOfTidyUp(sessionId),
    chatActsFor: (sessionId) =>
      readBotConversationActsFor(
        runtime,
        isOrcaSessionId(sessionId) ? canonicalOrcaSessionId(sessionId) : sessionId
      )?.actsFor,
    worker: (handle, paneKey) => {
      const db = runtime.parts.orchestration.getExistingOrchestrationDb()
      const own = db?.dispatchLookup.getActiveDispatchForIdentity(handle, paneKey ?? undefined)
      if (!db || !own) {
        return null
      }
      const party = { address: handle, terminalHandle: null, paneKey, orcaSessionId: null }
      const creator = creatorSession(db, party)
      return {
        chatId: creator.sessionId,
        startedFromTerminal: creator.terminalCreated,
        actsFor: own.acts_for ? stampedActsFor(own.acts_for) : null
      }
    },
    turn: (sessionId) =>
      readBotTurn(runtime, runtime.parts.orchestration.getOrchestrationDb(), sessionId)
  }
}

async function chatWorksForOwner(
  chatId: string,
  token: BotTokenCaller,
  reads: KnowledgeCallerReads
): Promise<boolean> {
  const bot = reads.chatBot(chatId)
  if (!bot) {
    const background = reads.backgroundRunBot(chatId)
    if (background !== null) {
      // A colleague's own background run: nobody else asked for it.
      return token.kind !== 'bot' || token.bot.id === background
    }
    const recorded = reads.chatActsFor(chatId)
    // A colleague's token away from its own chats names no turn to read.
    return token.kind === 'owner' && (recorded === undefined || actsForOwner(recorded))
  }
  if (token.kind === 'bot' && token.bot.id !== bot.id) {
    return false
  }
  const { turn, triggeredBy } = await reads.turn(chatId)
  // An outside event (a webhook, a chat-app message) behind the turn is someone else's ask too.
  return turnActsForOwner(turn) && turn.origin === undefined && !triggeredBy
}

async function worksForOwner(
  params: { botToken?: string },
  context: KnowledgeCallerContext,
  reads: KnowledgeCallerReads
): Promise<boolean> {
  // A teammate's device, a plugin, or a run on a paired computer is not the owner asking here.
  if (
    context.callerScope?.kind === 'bot-share' ||
    context.plugin !== undefined ||
    context.orchestrationCaller?.kind === 'peer'
  ) {
    return false
  }
  // An agent on another computer: its turn is not this host's to read.
  if (context.caller?.kind === 'paired-device' && isAgentRpcCaller(context.caller)) {
    return false
  }
  const token = reads.tokenCaller(params.botToken, context.pairedDeviceId)
  if (token.kind === 'ended') {
    return false
  }
  const session = sessionCallerOf(context.orchestrationCaller)
  const evidence = context.orchestrationCompatibilityEvidence
  const handle = session?.address ?? evidence?.terminalHandle
  const paneKey = session?.paneKey ?? evidence?.paneKey ?? null
  if (handle || paneKey) {
    // A worker's record must be readable before "no record" can mean "not a worker".
    await reads.ready()
  }
  const worker = handle || paneKey ? reads.worker(handle ?? '', paneKey) : null
  if (worker) {
    if (worker.actsFor && !actsForOwner(worker.actsFor)) {
      return false
    }
    return worker.chatId === null
      ? token.kind === 'owner' && worker.startedFromTerminal
      : chatWorksForOwner(worker.chatId, token, reads)
  }
  // No chat named: the owner's own terminal, unless a colleague's token says otherwise.
  return session ? chatWorksForOwner(session.sessionId, token, reads) : token.kind === 'owner'
}

/** Whether a knowledge call works for the signed-in owner; anything unreadable counts as not. */
export async function knowledgeCallerWorksForOwner(
  params: { botToken?: string },
  context: KnowledgeCallerContext & Pick<RpcContext, 'runtime'>,
  reads: KnowledgeCallerReads = hostReads(context.runtime)
): Promise<boolean> {
  try {
    return await worksForOwner(params, context, reads)
  } catch (error) {
    console.warn('[octotek-knowledge] could not tell whom a call works for', error)
    return false
  }
}
