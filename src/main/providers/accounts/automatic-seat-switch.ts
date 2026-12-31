// At a limit, moves only the colleague whose own account ran out. Nothing is selected: recording that
// the account is spent makes its seat stand the next one in, until the reset frees the chosen one.
import { getManagedAccountDisplayName } from '#shared/agent-accounts/managed-account-display-names'
import {
  hasSwitchDestination,
  switchDestinationBlock
} from '#shared/agent-accounts/switch-destination'
import {
  automaticAccountSwitchAfter,
  readAutomaticAccountSwitchHandledCuts,
  readHandledSwitchRoot
} from '#shared/settings/host-owned-settings'
import { readPausedAccountIds } from '#shared/settings/paused-accounts'
import type { AccountSeatReader } from '../../bots/accounts/bot-account-seat'
import { hasClaudeNonSubscriptionSettingsEnv, initialSwitchStop } from './account-recovery-history'
import {
  automaticSwitchCutIdentity,
  type AccountSwitchStatePatch
} from './automatic-account-switch'
import type {
  AutomaticAccountSwitchCut,
  AutomaticAccountSwitchResult,
  AutomaticSwitchAdapter,
  HostAutomaticAccountSwitchRequest
} from './automatic-switch-adapter'
import {
  otherHostAccountsSkipReason,
  recordHandledSwitchCuts,
  type AccountSwitchSettings,
  type ManagedAccountLane
} from './automatic-switch-reason'
import { recordManagedSourceCooldowns } from './automatic-switch-source-recording'

type SeatSwitchDeps = Omit<
  Parameters<typeof recordManagedSourceCooldowns<AccountSwitchSettings>>[6],
  'skipHome' | 'saveState'
> & {
  lane: ManagedAccountLane
  saveState: (patch: AccountSwitchStatePatch) => void
  launchEnv: () => NodeJS.ProcessEnv
  accountSeat: AccountSeatReader
  targetHold: NonNullable<AutomaticSwitchAdapter['targetHold']>
  now: () => number
}

export async function moveSeatAfterLimit(
  { cuts, isCurrent, commitAtCut, stop }: HostAutomaticAccountSwitchRequest,
  deps: SeatSwitchDeps
): Promise<AutomaticAccountSwitchResult | undefined> {
  const { provider } = deps.lane
  const now = deps.now()
  const after = automaticAccountSwitchAfter(deps.settings(), provider)
  const launchEnv = deps.launchEnv()
  if (after >= now || initialSwitchStop(provider, launchEnv, false) === 'external_login') {
    return stop?.(initialSwitchStop(provider, launchEnv, after >= now))
  }
  const settings = await recordManagedSourceCooldowns(
    provider,
    cuts,
    after,
    now,
    deps.lane.accounts(deps.settings()) ?? [],
    isCurrent,
    {
      ...deps,
      ...(provider === 'claude' ? { skipHome: hasClaudeNonSubscriptionSettingsEnv } : {})
    }
  )
  const handled = readAutomaticAccountSwitchHandledCuts(settings, provider)
  const cutIdOf = (cut: AutomaticAccountSwitchCut) => automaticSwitchCutIdentity(cut.id, cut.cut)
  const pending = cuts.filter(
    (cut) => !readHandledSwitchRoot(handled, cutIdOf(cut)).present && isCurrent(cut)
  )
  const seatAccount = ({ record }: AutomaticAccountSwitchCut) => {
    const seat = record && deps.accountSeat(record)
    return seat && !seat.unavailable ? seat.accountId : undefined
  }
  const hitAccount = (cut: AutomaticAccountSwitchCut) => cut.launchedAccountId ?? null
  const holds = (account: string | null, { record }: AutomaticAccountSwitchCut) =>
    deps.targetHold(account, record?.options?.model, deps.now()) !== undefined
  const isMoved = (cut: AutomaticAccountSwitchCut) => {
    const account = seatAccount(cut)
    return account !== undefined && account !== hitAccount(cut) && !holds(account, cut)
  }
  const trigger = pending.find(isMoved)
  if (!trigger) {
    // Without a recorded limit the account was never proven spent, so no account is ruled out.
    const spent = pending.filter((cut) => holds(hitAccount(cut), cut))
    return spent.length
      ? { reasons: spent.map((cut) => ({ cut, reason: skipReason(deps, hitAccount(cut)) })) }
      : stop?.('source_unknown')
  }
  return commitAtCut(trigger, async () => {
    const account = seatAccount(trigger)
    if (account === undefined || !isMoved(trigger)) {
      return stop?.('person_or_newer_work')
    }
    const latest = deps.settings()
    const moved = pending.filter((cut) => seatAccount(cut) === account && isMoved(cut))
    deps.saveState(recordHandledSwitchCuts(latest, provider, moved.map(cutIdOf)))
    const saved = deps.lane.accounts(latest)?.find(({ id }) => id === account)
    const label =
      saved &&
      (getManagedAccountDisplayName(latest.managedAccountDisplayNames, provider, saved.id) ??
        saved.email)
    return { ...trigger, ...(label ? { movedTo: label } : {}), handled: moved }
  })
}

function skipReason(
  { lane, settings }: Pick<SeatSwitchDeps, 'lane' | 'settings'>,
  hit: string | null
) {
  const current = settings()
  const accounts = lane.accounts(current) ?? []
  const paused = readPausedAccountIds(current, lane.provider)
  const blocked = otherHostAccountsSkipReason(accounts, hit, paused)
  if (blocked) {
    return blocked
  }
  const signedIn = accounts.filter(
    (account) => !switchDestinationBlock(account, paused) && account.signedOutAt === undefined
  )
  return hasSwitchDestination(signedIn, hit, paused) ? 'all-cooling-down' : 'not-signed-in'
}
