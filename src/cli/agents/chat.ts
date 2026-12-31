import {
  HOSTS_BEFORE,
  isMethodMissing,
  type HostsBefore
} from '#shared/older-versions/hosts-before'
import { formatChatAccount, readChatAccountPick } from './chat-account'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { getPresentNonBlankStringFlag, getRequiredStringFlag } from '../arguments/flags'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { normalizeAgentReference } from '../tab-reference/copied-tab-reference'
import { parseOrcaSessionAddress } from '#shared/agent-session/identity/orca-session-address'
import { readInjectedAgentSessionId } from '#shared/agent-session/lifecycle/launch/agent-session-caller-env'

export const CHAT_HANDLERS: Record<string, CommandHandler> = {
  'chat rename': async ({ flags, client, json }) => {
    const name = getRequiredStringFlag(flags, 'name')
    const sessionId = readChatSessionId({ flags, client })
    const result = await client
      .call('agentSession.rename', { sessionId, name })
      .catch((error: unknown) => {
        throw explainChatRefusal(error, sessionId, HOSTS_BEFORE.v1_4_241, RENAME_REFUSED)
      })
    if (!result.result.applied) {
      throw new RuntimeClientError('invalid_argument', 'Not renamed: the name has no visible text.')
    }
    printResult(result, json, (value) => `Renamed chat to "${value.name}".`)
  },
  'chat account': async (ctx) => {
    const { client, json } = ctx
    const sessionId = readChatSessionId(ctx)
    const refuse = (error: unknown) => {
      throw explainChatRefusal(error, sessionId, HOSTS_BEFORE.v1_4_328, CHAT_ACCOUNT_REFUSED)
    }
    const current = await client.call('agentSession.account', { sessionId }).catch(refuse)
    const pick = await readChatAccountPick(ctx, current.result.agent)
    const result = pick
      ? await client.call('agentSession.setAccount', { sessionId, ...pick }).catch(refuse)
      : current
    printResult(result, json, formatChatAccount)
  }
}

const RENAME_REFUSED =
  'This Orca host cannot rename chats from the CLI. Update Orca on that host, or check that it has chats turned on.'

const CHAT_ACCOUNT_REFUSED =
  'This Orca host cannot give a chat its own account. Update Orca on that host, or check that it has chats turned on.'

function readChatSessionId({ flags, client }: Pick<HandlerContext, 'flags' | 'client'>): string {
  // An empty --session must not fall back to this chat; the injected id is local-only.
  const rawSessionId =
    getPresentNonBlankStringFlag(flags, 'session') ??
    (client.isRemote ? undefined : readInjectedAgentSessionId())
  if (!rawSessionId) {
    throw new RuntimeClientError(
      'invalid_argument',
      client.isRemote
        ? 'Missing required --session: on a paired host, name the chat by its session id.'
        : 'Missing required --session: this is not running inside a chat, so name the chat by its session id.'
    )
  }
  // Accept copied chat tab IDs and the `orca_session_id:` address `orca agent list` prints.
  const reference = normalizeAgentReference(rawSessionId)
  return parseOrcaSessionAddress(reference) ?? reference
}

// The host answers with bare wire codes; say what they mean for this command.
function explainChatRefusal(
  error: unknown,
  sessionId: string,
  before: HostsBefore,
  unsupported: string
): unknown {
  if (!(error instanceof RuntimeClientError)) {
    return error
  }
  if (error.message === 'agent_session_identity_required') {
    return new RuntimeClientError(
      'agent_session_identity_required',
      `No chat with session id ${sessionId} on this host.`
    )
  }
  if (error.message === 'structured_agent_session_unsupported' || isMethodMissing(error, before)) {
    return new RuntimeClientError('incompatible_runtime', unsupported)
  }
  return error
}
