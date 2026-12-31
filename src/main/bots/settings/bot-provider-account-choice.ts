import type { BotAgent } from '#shared/bot-types'
import {
  botAccountRoster,
  botProviderAccountFor,
  type BotProviderAccount,
  type BotProviderAccountPick
} from '#shared/bots/settings/bot-provider-account'
import type { GlobalSettings } from '#shared/settings/global-settings-types'
import { InvalidArgumentError } from '../../runtime/rpc/core'

/** The account a pick names on this host, for a bot that runs on `agent`. */
export function resolveBotProviderAccount(
  { provider, accountId }: BotProviderAccountPick,
  agent: BotAgent,
  settings: Partial<Pick<GlobalSettings, 'claudeManagedAccounts' | 'codexManagedAccounts'>>
): BotProviderAccount {
  if (provider !== agent) {
    throw new InvalidArgumentError(
      `This bot runs on ${agent}, so it can't use a ${provider} account.`
    )
  }
  if (accountId === null) {
    return botProviderAccountFor(provider, null)
  }
  const account = botAccountRoster(settings, provider).find(({ id }) => id === accountId)
  if (!account) {
    throw new InvalidArgumentError(
      `No saved ${provider} account on this computer can run this bot under the id ${accountId}.`
    )
  }
  if (account.signedOutAt !== undefined) {
    throw new InvalidArgumentError('That account is signed out. Sign in to it first.')
  }
  return botProviderAccountFor(provider, account)
}
