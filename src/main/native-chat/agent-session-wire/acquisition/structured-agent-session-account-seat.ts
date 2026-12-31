import type { AgentSessionRecord } from '#shared/agent-session/lifecycle/agent-session-record'
import { keptRunningProviderRelayPid } from '../../../provider-relay/provider-relay-launch-inventory'
import type { TargetAccount } from '../../../runtime/agent-session/launch/structured-agent-account-route'
import {
  AgentSessionPreSpawnError,
  isAgentSessionPreSpawnError,
  isLaunchAccountFenced
} from '../providers/structured-agent-session-adapter-errors'
import type { AttachFlowInput } from './structured-agent-session-attach-flow'

const unavailable = (cause: unknown): AgentSessionPreSpawnError =>
  new AgentSessionPreSpawnError(cause, { reason: 'colleagueAccountUnavailable' })

/** Names the account a start runs on when one was chosen; undefined leaves the start to the host's selection.
 *  A kept agent reattaches on the account it already has, and its next message moves it. */
export function accountSeatTarget(
  input: Pick<AttachFlowInput, 'accountSeat' | 'passiveRelayRebind'>,
  record: AgentSessionRecord
): TargetAccount | undefined {
  const seat = input.accountSeat?.(record)
  if (!seat || input.passiveRelayRebind || keptRunningProviderRelayPid(record.sessionId) !== null) {
    return undefined
  }
  if (seat.unavailable) {
    throw unavailable(new Error('the account chosen for this chat is removed or signed out'))
  }
  return {
    accountId: seat.accountId,
    chosen: true,
    // Its owner's choice, not which account stands in: that can change while this start runs.
    current: () => {
      const now = input.accountSeat?.(record)
      return now?.owner === seat.owner && now.chosenId === seat.chosenId && !now.unavailable
    }
  }
}

/** A start its account refused says so, rather than that the host was switching accounts. */
export function accountSeatStartError(target: TargetAccount, error: unknown): unknown {
  const refused =
    isLaunchAccountFenced(error) ||
    (isAgentSessionPreSpawnError(error) && error.reason === 'claudeAccountFolderMissing')
  return refused && target.current() ? unavailable(error) : error
}
