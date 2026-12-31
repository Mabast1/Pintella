import * as z from 'zod'
import {
  ORDERED_ACCOUNT_PROVIDERS,
  type OrderedAccountProvider
} from '../../agent-accounts/provider-account-order'
import type {
  ClaudeManagedAccount,
  CodexManagedAccount
} from '../../agent-accounts/managed-account-types'
import { switchDestinationBlock } from '../../agent-accounts/switch-destination'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

/** The provider account a bot's chats run on; a bot without one follows its host's active account. */
export const BotProviderAccountSchema = lazyZodSchema(() =>
  z.object({
    provider: z.enum(ORDERED_ACCOUNT_PROVIDERS),
    /** Null is the host's System default login. */
    accountId: z.string().min(1).max(200).nullable(),
    /** Who the account is, so another computer or a new sign-in finds the same one again. */
    email: z.string().min(1).max(320).optional(),
    organization: z.string().min(1).max(200).optional()
  })
)
export type BotProviderAccount = z.infer<typeof BotProviderAccountSchema>

/** What a client picks; the bot's host fills in who that account is. */
export const BotProviderAccountPickSchema = lazyZodSchema(() =>
  BotProviderAccountSchema.pick({ provider: true, accountId: true })
)
export type BotProviderAccountPick = z.infer<typeof BotProviderAccountPickSchema>

/** The account in words, as commands print it. */
export const botProviderAccountName = ({
  provider,
  accountId,
  email
}: BotProviderAccount): string => email ?? accountId ?? `the ${provider} CLI's own login`

type SavedProviderAccount = ClaudeManagedAccount | CodexManagedAccount

type AccountRosters = {
  claudeManagedAccounts?: readonly ClaudeManagedAccount[]
  codexManagedAccounts?: readonly CodexManagedAccount[]
}

const NO_ACCOUNTS_PAUSED: ReadonlySet<string> = new Set()

export function isAccountProvider(agent: unknown): agent is OrderedAccountProvider {
  return ORDERED_ACCOUNT_PROVIDERS.some((provider) => provider === agent)
}

/** This host's own: a WSL account runs only in its distro. */
export const isHostSavedAccount = (
  account: Parameters<typeof switchDestinationBlock>[0]
): boolean => !switchDestinationBlock(account, NO_ACCOUNTS_PAUSED)

/** The saved accounts a bot can run on. */
export function botAccountRoster(
  settings: AccountRosters,
  provider: OrderedAccountProvider
): readonly SavedProviderAccount[] {
  const saved: readonly SavedProviderAccount[] =
    (provider === 'claude' ? settings.claudeManagedAccounts : settings.codexManagedAccounts) ?? []
  return saved.filter(isHostSavedAccount)
}

/** What tells a saved account apart, in settings and in the lists a host sends. */
export type AccountIdentity = {
  id: string
  email: string
  organizationUuid?: string | null
  workspaceAccountId?: string | null
}

const organizationOf = (account: AccountIdentity): string | undefined =>
  account.organizationUuid || account.workspaceAccountId || undefined

export function botProviderAccountFor(
  provider: OrderedAccountProvider,
  account: AccountIdentity | null
): BotProviderAccount {
  const organization = account ? organizationOf(account) : undefined
  return {
    provider,
    accountId: account?.id ?? null,
    ...(account ? { email: account.email } : {}),
    ...(organization ? { organization } : {})
  }
}

/** The saved account a choice names here: by id, else the only one with the same sign-in. */
export function matchBotProviderAccount<Account extends AccountIdentity>(
  choice: BotProviderAccount,
  roster: readonly Account[]
): Account | undefined {
  const byId = roster.find((account) => account.id === choice.accountId)
  if (byId || !choice.email) {
    return byId
  }
  const email = choice.email.trim().toLowerCase()
  const same = roster.filter(
    (account) =>
      account.email.trim().toLowerCase() === email &&
      organizationOf(account) === choice.organization
  )
  return same.length === 1 ? same[0] : undefined
}
