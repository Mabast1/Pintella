// Standing instructions over RPC. A colleague proposes, lists and pauses its own; everything that
// gives permission or acts is a person's press in their own window or phone.
import {
  type StandingProposalView,
  standingCardBody
} from '../../../../shared/bots/standing-instruction-proposal'
import type { Bot } from '../../../../shared/bot-types'
import {
  StandingAnswer,
  StandingChoose,
  StandingConfirm,
  StandingInstructionRef,
  StandingList,
  StandingProposalRef,
  StandingPropose,
  StandingSetAllPaused,
  StandingSetEnabled,
  StandingTools
} from '../../../../shared/rpc-contract/bots-standing-params'
import { writeInChatThrough } from '../../../bots/chats/bot-chat-status-line'
import { refuseBotGroupRoomCard } from '../../../bots/groups/bot-group-session-access'
import { LOOK_AROUND_REFUSAL } from '../../../bots/bot-look-around-policy'
import { botOfSession } from '../../../bots/chats/bot-session-tabs'
import { StandingDeskRefused } from '../../../bots/standing-instruction-desk'
import { standingDeskOf, standingListOf } from '../../../bots/standing-instruction-desk-runtime'
import { standingInstructionsOf } from '../../../bots/standing-instruction-runtime'
import { StandingTermsRefused } from '../../../bots/standing-instruction-terms'
import { standingToolsText } from '../../../bots/standing-instruction-tools'
import { StandingTargetRefused } from '../../../bots/standing-targets/standing-target-refused'
import { getStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { isPersonRpcCaller } from '../callers/rpc-caller-identity'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'

const PERSON_ONLY = 'Only your owner can do that, in the app.'

function personOnly(context: RpcContext): void {
  if (!isPersonRpcCaller(context)) {
    throw new InvalidArgumentError(PERSON_ONLY)
  }
}

/** The colleague whose own chat this is; a background run has no say in what runs next. */
function callingBot(callerSessionId: string | undefined, context: RpcContext): Bot {
  const { runtime, pairedDeviceId } = context
  runtime.parts.bots.records.assertEnabled()
  // A session id names a chat only on its own host.
  const bot =
    callerSessionId && pairedDeviceId === undefined
      ? botOfSession(runtime.parts.bots.records, callerSessionId)
      : null
  if (!bot || !callerSessionId) {
    throw new InvalidArgumentError('Run this from a colleague’s chat.')
  }
  if (runtime.parts.bots.lookAround.botOfLook(callerSessionId)) {
    throw new InvalidArgumentError(LOOK_AROUND_REFUSAL)
  }
  return bot
}

/** What the app refused in words for whoever asked, told apart from its own failures. */
async function answered<T>(work: () => Promise<T> | T): Promise<T> {
  try {
    return await work()
  } catch (error) {
    throw error instanceof StandingDeskRefused ||
      error instanceof StandingTermsRefused ||
      error instanceof StandingTargetRefused
      ? new InvalidArgumentError(error.message)
      : error
  }
}

export const BOT_STANDING_METHODS = [
  defineMethod({
    name: 'bots.standing.list',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: StandingList,
    handler: ({ botId, callerSessionId }, context) => {
      if (isPersonRpcCaller(context) && botId) {
        return standingListOf(context.runtime, botId)
      }
      const view = standingListOf(context.runtime, callingBot(callerSessionId, context).id)
      // What it found and drafted stays with the owner; the colleague sees its terms.
      return { ...view, waiting: [], recent: [] }
    }
  }),
  defineMethod({
    name: 'bots.standing.tools',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: StandingTools,
    handler: ({ callerSessionId, ...query }, context) =>
      answered(async () => ({
        text: await standingToolsText(
          standingInstructionsOf(context.runtime).targetDeps,
          callingBot(callerSessionId, context),
          query
        )
      }))
  }),
  defineMethod({
    name: 'bots.standing.propose',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: StandingPropose,
    handler: ({ callerSessionId, draft, changes }, context) =>
      answered(async () => {
        const bot = callingBot(callerSessionId, context)
        refuseBotGroupRoomCard(callerSessionId)
        const host = getStructuredAgentSessionHost()
        if (!host) {
          throw new InvalidArgumentError('Run this from your chat in the app.')
        }
        const proposal = await standingDeskOf(context.runtime).propose(
          bot.id,
          callerSessionId,
          draft,
          changes
        )
        const shown = await writeInChatThrough(
          host,
          callerSessionId,
          standingCardBody({ botId: bot.id, proposalId: proposal.id, name: proposal.terms.name }),
          'standing-instruction:',
          proposal.id
        )
        if (!shown) {
          throw new InvalidArgumentError('The card could not be shown in this chat. Try again.')
        }
        return {
          id: proposal.id,
          botId: bot.id,
          message: [
            'Your owner now sees a card with exactly these steps.',
            changes
              ? 'Nothing changes until they press Save change.'
              : 'Nothing runs until they press Turn on.',
            ...(changes && context.runtime.parts.bots.standing.store.get(changes)?.enabled === false
              ? [
                  'It is paused, and saving does not start it: say that they turn it on in Activity.'
                ]
              : []),
            'Say in one short line that the card is ready; do not repeat its steps.'
          ].join(' ')
        }
      })
  }),
  defineMethod({
    name: 'bots.standing.proposal',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: StandingProposalRef,
    handler: async ({ id }, context): Promise<{ view: StandingProposalView | null }> => {
      personOnly(context)
      const { runtime } = context
      const proposal = runtime.parts.bots.standing.proposals.get(id)
      if (!proposal) {
        return { view: null }
      }
      const desk = standingDeskOf(runtime)
      const instructionId = proposal.instructionId ?? proposal.changes
      const instruction = instructionId
        ? runtime.parts.bots.standing.store.get(instructionId)
        : undefined
      const hookId = proposal.instructionId
        ? standingListOf(runtime, proposal.botId).instructions.find(
            (entry) => entry.id === proposal.instructionId
          )?.hookId
        : undefined
      return {
        view: {
          proposal,
          keys: proposal.status === 'open' ? await desk.keysToType(proposal.terms) : [],
          ...(hookId ? { hookId } : {}),
          ...(proposal.instructionId && !instruction ? { removed: true } : {}),
          ...(instruction && !instruction.enabled ? { paused: true } : {})
        }
      }
    }
  }),
  defineMethod({
    name: 'bots.standing.confirm',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: StandingConfirm,
    handler: ({ id, steps, keys }, context) =>
      answered(async () => {
        personOnly(context)
        const instruction = await standingDeskOf(context.runtime).confirm(id, steps, keys)
        return { instructionId: instruction.id }
      })
  }),
  defineMethod({
    name: 'bots.standing.decline',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: StandingProposalRef,
    handler: ({ id }, context) =>
      answered(() => {
        personOnly(context)
        standingDeskOf(context.runtime).decline(id)
        return { declined: true }
      })
  }),
  defineMethod({
    name: 'bots.standing.choose',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: StandingChoose,
    handler: ({ id, steps }, context) =>
      answered(async () => {
        personOnly(context)
        await standingDeskOf(context.runtime).choose(id, steps)
        return { saved: true }
      })
  }),
  defineMethod({
    name: 'bots.standing.setEnabled',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: StandingSetEnabled,
    handler: ({ id, enabled, callerSessionId }, context) =>
      answered(async () => {
        if (!isPersonRpcCaller(context)) {
          // Stopping is always safe; starting again is the owner's.
          const bot = callingBot(callerSessionId, context)
          if (enabled || context.runtime.parts.bots.standing.store.get(id)?.botId !== bot.id) {
            throw new InvalidArgumentError(PERSON_ONLY)
          }
        }
        await standingDeskOf(context.runtime).setEnabled(id, enabled)
        return { enabled }
      })
  }),
  defineMethod({
    name: 'bots.standing.setAllPaused',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: StandingSetAllPaused,
    handler: ({ paused }, context) =>
      answered(async () => {
        personOnly(context)
        await standingDeskOf(context.runtime).setAllPaused(paused)
        return { paused }
      })
  }),
  defineMethod({
    name: 'bots.standing.remove',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: StandingInstructionRef,
    handler: ({ id }, context) =>
      answered(async () => {
        personOnly(context)
        await standingDeskOf(context.runtime).remove(id)
        return { removed: true }
      })
  }),
  defineMethod({
    name: 'bots.standing.tryNow',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: StandingInstructionRef,
    handler: ({ id }, context) =>
      answered(async () => {
        personOnly(context)
        await standingDeskOf(context.runtime).tryNow(id)
        return { started: true }
      })
  }),
  defineMethod({
    name: 'bots.standing.answer',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: StandingAnswer,
    handler: async ({ key, answer, edited }, context) => {
      personOnly(context)
      const { actions } = standingInstructionsOf(context.runtime)
      return { result: answer === 'do' ? await actions.approve(key, edited) : actions.skip(key) }
    }
  })
]
