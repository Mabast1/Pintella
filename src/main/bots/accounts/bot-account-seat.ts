// Which provider account a colleague's chats run on when its owner chose one for it. Everything here
// is read, never saved: at a limit the next account stands in, and the chosen one is back at its reset.

import {
  accountsAfterInOrder,
  type AccountQuotaDemand
} from '#shared/agent-accounts/next-account-in-order'
import {
  defaultProviderAccountOrder,
  normalizeProviderAccountOrder,
  type OrderedAccountProvider
} from '#shared/agent-accounts/provider-account-order'
import { switchDestinationBlock } from '#shared/agent-accounts/switch-destination'
import type { AgentSessionRecord } from '#shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '#shared/bot-types'
import { createBotLookupIndex } from '#shared/bots/core/bot-lookup-index'
import {
  botAccountRoster,
  isAccountProvider,
  matchBotProviderAccount
} from '#shared/bots/settings/bot-provider-account'
import { LOCAL_EXECUTION_HOST_ID } from '#shared/execution-host/execution-host'
import { isAutomaticSwitchingOn } from '#shared/settings/automatic-account-switching'
import { readPausedAccountIds } from '#shared/settings/paused-accounts'
import type { AccountSwitchSettings } from '../../providers/accounts/automatic-account-switch'
import {
  latestAccountReading,
  usageRejectsLogin
} from '../../providers/accounts/next-account-resolution'
import type { RateLimitService } from '../../rate-limits/service/rate-limit-service'
import { switchTargetHold } from '../../runtime/agent-session/installation/switch-target-hold'
import { botOwnerOf, type BotWorkspacePlaceStore } from '../workspaces/bot-workspace-place'

export type AccountSeatChat = Pick<AgentSessionRecord, 'provider' | 'location'> & {
  sessionId?: string
  options?: { model?: string }
}

export type AccountSeat = {
  /** The colleague; its chats on one provider move together, and never with anyone else's. */
  botId: string
  provider: OrderedAccountProvider
  /** The account a start uses now: the chosen one, or the one standing in at its limit. Null is
   *  System default. */
  accountId: string | null
  /** The account its owner chose, here under this host's id for it. */
  chosenId: string | null
  /** The chosen account can't start a chat here; nothing stands in for it. */
  unavailable?: true
}

export type AccountSeatReader = (chat: AccountSeatChat) => AccountSeat | undefined

type AccountSeatStore = Omit<BotWorkspacePlaceStore, 'getBots'> & {
  getBots?: () => readonly Bot[]
}

const NO_BOTS: readonly Bot[] = []

export type BotAccountSeats = {
  seatOf: AccountSeatReader
  /** Changes when any bot's choice does, so what was read under the old one is read again. */
  choicesWitness: () => string
}

export function createBotAccountSeats(deps: {
  store: () => AccountSeatStore | null | undefined
  settings: () => AccountSwitchSettings
  rateLimits: () => RateLimitService | null
  /** The bot of a chat its workspace doesn't name: a group member's. */
  memberBotId: (sessionId: string) => string | null | undefined
}): BotAccountSeats {
  const bots = () => deps.store()?.getBots?.() ?? NO_BOTS
  const index = createBotLookupIndex(bots)
  const holds = {
    claude: switchTargetHold('claude', deps.settings, deps.rateLimits),
    codex: switchTargetHold('codex', deps.settings, deps.rateLimits)
  }
  const witnesses = new WeakMap<readonly Bot[], string>()
  const choicesWitness = () => {
    const current = bots()
    let witness = witnesses.get(current)
    if (witness === undefined) {
      witness = current
        .flatMap(({ id, providerAccount: choice }) =>
          choice ? [JSON.stringify([id, choice.provider, choice.accountId, choice.email])] : []
        )
        .join()
      witnesses.set(current, witness)
    }
    return witness
  }

  const botOf = ({ sessionId, location }: AccountSeatChat): Bot | null | undefined => {
    const home = index.byHome(location.workspaceId)
    if (home) {
      return home
    }
    const memberId = sessionId ? deps.memberBotId(sessionId) : undefined
    if (memberId) {
      return index.byId(memberId)
    }
    const owner = botOwnerOf(deps.store(), location, { localAncestorsOnly: true })
    return owner?.kind === 'bot' ? index.byId(owner.botId) : undefined
  }

  const standIn = (
    provider: OrderedAccountProvider,
    chosenId: string | null,
    model: string | AccountQuotaDemand | undefined,
    now: number
  ): string | undefined => {
    const settings = deps.settings()
    const paused = readPausedAccountIds(settings, provider)
    const observations = deps.rateLimits()?.cachedAccountUsage(provider, true)
    const order = normalizeProviderAccountOrder(
      defaultProviderAccountOrder(botAccountRoster(settings, provider)),
      settings.providerAccountOrder?.[provider]
    )
    return accountsAfterInOrder(order, chosenId).find(
      (account) =>
        account.signedOutAt === undefined &&
        !switchDestinationBlock(account, paused) &&
        !usageRejectsLogin(latestAccountReading(observations, account.id), account, now) &&
        holds[provider](account.id, model, now) === undefined
    )?.id
  }

  const seatOf: AccountSeatReader = (chat) => {
    const { provider, location } = chat
    if (
      !isAccountProvider(provider) ||
      location.wslDistro !== null ||
      location.executionHostId !== LOCAL_EXECUTION_HOST_ID ||
      !choicesWitness()
    ) {
      return undefined
    }
    const bot = botOf(chat)
    const choice = bot?.providerAccount
    if (!bot || choice?.provider !== provider) {
      return undefined
    }
    const settings = deps.settings()
    const account =
      choice.accountId === null
        ? null
        : matchBotProviderAccount(choice, botAccountRoster(settings, provider))
    if (account === undefined || account?.signedOutAt !== undefined) {
      const chosenId = account?.id ?? choice.accountId
      return { botId: bot.id, provider, accountId: chosenId, chosenId, unavailable: true }
    }
    const chosenId = account?.id ?? null
    const now = Date.now()
    const model = chat.options?.model
    const spent =
      isAutomaticSwitchingOn(settings, provider) &&
      holds[provider](chosenId, model, now) !== undefined
    // With every account at its limit, the chosen one waits for its own reset.
    const accountId = (spent ? standIn(provider, chosenId, model, now) : undefined) ?? chosenId
    return { botId: bot.id, provider, accountId, chosenId }
  }

  return { seatOf, choicesWitness }
}
