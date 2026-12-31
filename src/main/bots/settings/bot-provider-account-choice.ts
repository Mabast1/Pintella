import type { BotAgent } from '#shared/bot-types'
import {
  botAccountRoster,
  botProviderAccountFor,
  type BotProviderAccount,
  type BotProviderAccountPick
} from '#shared/bots/settings/bot-provider-account'
import type { GlobalSettings } from '#shared/settings/global-settings-types'
import { InvalidArgumentError } from '../../runtime/rpc/core'

type SavedAccounts = Partial<Pick<GlobalSettings, 'claudeManagedAccounts' | 'codexManagedAccounts'>>

/** The saved account a pick names on this host; null is the CLI's own login. */
export function requireSavedProviderAccount(
  { provider, accountId }: BotProviderAccountPick,
  settings: SavedAccounts,
  user: 'bot' | 'chat'
) {
  if (accountId === null) {
    return null
  }
  const account = botAccountRoster(settings, provider).find(({ id }) => id === accountId)
  if (!account) {
    throw new InvalidArgumentError(
      `No saved ${provider} account on this computer can run this ${user} under the id ${accountId}.`
    )
  }
  if (account.signedOutAt !== undefined) {
    throw new InvalidArgumentError('That account is signed out. Sign in to it first.')
  }
  return account
}

/** The account a pick names on this host, for a bot that runs on `agent`. */
export function resolveBotProviderAccount(
  pick: BotProviderAccountPick,
  agent: BotAgent,
  settings: SavedAccounts
): BotProviderAccount {
  const { provider } = pick
  if (provider !== agent) {
    throw new InvalidArgumentError(
      `This bot runs on ${agent}, so it can't use a ${provider} account.`
    )
  }
  return botProviderAccountFor(provider, requireSavedProviderAccount(pick, settings, 'bot'))
}
