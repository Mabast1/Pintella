// Which provider account a chat runs on when one was chosen for its colleague, or for the chat itself.
// Nothing here is saved: at a limit the next account stands in, and the chosen one is back at its reset.

import {
  accountsAfterInOrder,
  type AccountQuotaDemand
} from '#shared/agent-accounts/next-account-in-order'
import {
  defaultProviderAccountOrder,
  normalizeProviderAccountOrder,
  type OrderedAccountProvider
} from '#shared/agent-accounts/provider-account-order'
import { isAgentChatAccounts } from '#shared/agent-session/options/accounts/agent-chat-account'
import { switchDestinationBlock } from '#shared/agent-accounts/switch-destination'
import type { Bot } from '#shared/bot-types'
import { createBotLookupIndex } from '#shared/bots/core/bot-lookup-index'
import {
  botAccountRoster,
  isAccountProvider,
  matchBotProviderAccount,
  type BotProviderAccount
} from '#shared/bots/settings/bot-provider-account'
import { LOCAL_EXECUTION_HOST_ID } from '#shared/execution-host/execution-host'
import { isAutomaticSwitchingOn } from '#shared/settings/automatic-account-switching'
import { readPausedAccountIds } from '#shared/settings/paused-accounts'
import type {
  AccountSeat,
  AccountSeatChat,
  AccountSeatReader
} from '../../providers/accounts/account-seat'
import type { AccountSwitchSettings } from '../../providers/accounts/automatic-account-switch'
import {
  latestAccountReading,
  usageRejectsLogin
} from '../../providers/accounts/next-account-resolution'
import type { RateLimitService } from '../../rate-limits/service/rate-limit-service'
import { switchTargetHold } from '../../runtime/agent-session/installation/switch-target-hold'
import { botOwnerOf, type BotWorkspacePlaceStore } from '../workspaces/bot-workspace-place'

type AccountSeatStore = Omit<BotWorkspacePlaceStore, 'getBots'> & {
  getBots?: () => readonly Bot[]
}

const NO_BOTS: readonly Bot[] = []

type SeatChoice = { owner: AccountSeat['owner']; choice: BotProviderAccount }

/** The account chosen for this chat alone; undefined follows its colleague or its computer. */
function chatAccountId(
  { chatAccounts }: AccountSeatChat,
  provider: OrderedAccountProvider
): string | null | undefined {
  return isAgentChatAccounts(chatAccounts) ? chatAccounts[provider] : undefined
}

export type BotAccountSeats = {
  seatOf: AccountSeatReader
  /** The colleague a chat belongs to, whose choice its chats follow. */
  botOf: (chat: AccountSeatChat) => Bot | undefined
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
          choice ? [JSON.stringify([id, choice])] : []
        )
        .join()
      witnesses.set(current, witness)
    }
    return witness
  }

  const botOf = ({ sessionId, location }: AccountSeatChat): Bot | undefined => {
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

  /** A colleague's chat follows its colleague only, so its account is set in one place. */
  const choiceOf = (
    chat: AccountSeatChat,
    provider: OrderedAccountProvider
  ): SeatChoice | undefined => {
    const accountId = chat.sessionId ? chatAccountId(chat, provider) : undefined
    if (accountId === undefined && !choicesWitness()) {
      return undefined
    }
    const bot = botOf(chat)
    if (bot) {
      const choice = bot.providerAccount
      return choice?.provider === provider ? { owner: `bot:${bot.id}`, choice } : undefined
    }
    return accountId === undefined
      ? undefined
      : { owner: `chat:${chat.sessionId}`, choice: { provider, accountId } }
  }

  const seatOf: AccountSeatReader = (chat) => {
    const { provider, location } = chat
    if (
      !isAccountProvider(provider) ||
      location.wslDistro !== null ||
      location.executionHostId !== LOCAL_EXECUTION_HOST_ID
    ) {
      return undefined
    }
    const chosen = choiceOf(chat, provider)
    if (!chosen) {
      return undefined
    }
    const { owner, choice } = chosen
    const settings = deps.settings()
    const account =
      choice.accountId === null
        ? null
        : matchBotProviderAccount(choice, botAccountRoster(settings, provider))
    if (account === undefined || account?.signedOutAt !== undefined) {
      const chosenId = account?.id ?? choice.accountId
      return { owner, provider, accountId: chosenId, chosenId, unavailable: true }
    }
    const chosenId = account?.id ?? null
    const now = Date.now()
    const model = chat.options?.model
    const spent =
      isAutomaticSwitchingOn(settings, provider) &&
      holds[provider](chosenId, model, now) !== undefined
    // With every account at its limit, the chosen one waits for its own reset.
    const accountId = (spent ? standIn(provider, chosenId, model, now) : undefined) ?? chosenId
    return { owner, provider, accountId, chosenId }
  }

  return { seatOf, botOf, choicesWitness }
}
