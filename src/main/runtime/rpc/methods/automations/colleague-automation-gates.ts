// OctoTEK: what a colleague's own agent may do to automations without its owner's press.
import { InvalidArgumentError, type RpcContext } from '../../core'
import { isPersonRpcCaller } from '../../callers/rpc-caller-identity'
import {
  askedByColleague,
  colleagueAutomationCreate,
  colleagueAutomationEditRefusal
} from '../../../../bots/automation-owner-press'

/** A person's own window or phone may name any chat; only the agent in one is held to its owner. */
const fromColleague = (caller: string | undefined, context: RpcContext): boolean =>
  !isPersonRpcCaller(context) && askedByColleague(context.runtime.parts.bots.records, caller)

/** A colleague's create held off for its owner; null for a person's or a single run. Throws a refusal. */
export function colleagueCreateHold(
  caller: string | undefined,
  context: RpcContext,
  asked: Parameters<typeof colleagueAutomationCreate>[0]
): { held: { enabled: false }; awaitsOwner: string } | null {
  const owned = fromColleague(caller, context) ? colleagueAutomationCreate(asked) : null
  if (owned && 'refusal' in owned) {
    throw new InvalidArgumentError(owned.refusal)
  }
  return owned
}

/** Throws when a colleague's edit would start what its owner has not. */
export function assertColleagueMayEdit(
  caller: string | undefined,
  context: RpcContext,
  current: Parameters<typeof colleagueAutomationEditRefusal>[0],
  updates: Parameters<typeof colleagueAutomationEditRefusal>[1]
): void {
  const refusal = colleagueAutomationEditRefusal(current, updates)
  if (refusal && fromColleague(caller, context)) {
    throw new InvalidArgumentError(refusal)
  }
}
