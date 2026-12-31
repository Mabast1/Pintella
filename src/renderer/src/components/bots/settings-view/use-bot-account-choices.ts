// The provider accounts a bot can run on, as its own computer lists them, and the one it runs on now.
import { useMemo } from 'react'
import { buildClaudeStatusSwitchGroups } from '@/components/status-bar/accounts/status-bar-claude-accounts'
import { buildCodexStatusSwitchGroups } from '@/components/status-bar/accounts/status-bar-codex-accounts'
import {
  getClaudeAccountRosterSyncKey,
  getCodexAccountRosterSyncKey
} from '@/components/status-bar/accounts/provider-account-sync-key'
import { useProviderAccountList } from '@/components/status-bar/accounts/use-provider-account-list'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import { useBotHostHas } from '@/lib/bot-host-status'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { botTarget, type BotOnHost } from '@/lib/bot-hosts'
import {
  emptyClaudeAccountsState,
  emptyCodexAccountsState
} from '@/runtime/provider-accounts/observations/runtime-provider-accounts-client'
import { recomputeOn } from '@/lib/recompute-on'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { OrderedAccountProvider } from '#shared/agent-accounts/provider-account-order'
import { BOTS_PROVIDER_ACCOUNT_RUNTIME_CAPABILITY } from '#shared/bot-runtime-capabilities'
import type { Bot } from '#shared/bot-types'
import {
  isAccountProvider,
  isHostSavedAccount,
  matchBotProviderAccount,
  type AccountIdentity
} from '#shared/bots/settings/bot-provider-account'

export type BotAccountChoice = {
  /** Null is the agent's own CLI login. */
  id: string | null
  label: string
  detail: string | null
  /** The computer's active account, which a bot without its own follows. */
  active: boolean
  needsSignIn: boolean
}

export type BotAccountChoices = {
  provider: OrderedAccountProvider
  choices: readonly BotAccountChoice[]
  /** The bot's own account; undefined follows the computer, null isn't saved there. */
  chosen: BotAccountChoice | null | undefined
}

const HOST_TARGET = { runtime: 'host', wslDistro: null } as const
const NO_CLAUDE_ACCOUNTS = emptyClaudeAccountsState()
const NO_CODEX_ACCOUNTS = emptyCodexAccountsState()

/** A bot, or one still being made on a computer. */
export type BotAccountOwner = Pick<Bot, 'agent' | 'shareViewer' | 'providerAccount'> & BotOnHost

/** Null where there is nothing to choose: another agent, an older or unread host, someone else's bot,
 *  or no saved account. */
export function useBotAccountChoices(
  bot: BotAccountOwner,
  offered = true
): BotAccountChoices | null {
  const provider = isAccountProvider(bot.agent) ? bot.agent : null
  const offline = useBotHostOffline(bot.hostId)
  const supported = useBotHostHas(bot.hostId, BOTS_PROVIDER_ACCOUNT_RUNTIME_CAPABILITY)
  const enabled = offered && provider !== null && supported && !offline && !bot.shareViewer
  const target = botTarget(bot)
  const local = target.kind === 'local'
  // Another computer's list is read again on coming back from Settings, where Sign in leads.
  const remoteKey = useAppStoreKey('activeView', (view) =>
    !local && view === 'settings' ? 'settings' : ''
  )
  const claudeKey = useAppStoreKey('settings', (settings) =>
    local ? getClaudeAccountRosterSyncKey(settings) : remoteKey
  )
  const codexKey = useAppStoreKey('settings', (settings) =>
    local ? getCodexAccountRosterSyncKey(settings) : remoteKey
  )
  // Only this computer's settings say an account was signed out by a failed turn.
  const signedOutIds = useAppStoreKey('settings', (settings) =>
    local && provider
      ? (provider === 'claude' ? settings?.claudeManagedAccounts : settings?.codexManagedAccounts)
          ?.filter((account) => account.signedOutAt !== undefined)
          .map(({ id }) => id)
          .join()
      : undefined
  )
  const claude = useProviderAccountList(
    'claude',
    target,
    claudeKey,
    NO_CLAUDE_ACCOUNTS,
    enabled && provider === 'claude'
  )
  const codex = useProviderAccountList(
    'codex',
    target,
    codexKey,
    NO_CODEX_ACCOUNTS,
    enabled && provider === 'codex'
  )
  const language = useUiLanguageRevision()
  const loaded = enabled && (provider === 'claude' ? claude : codex).accountsLoaded
  const own = bot.providerAccount?.provider === provider ? bot.providerAccount : undefined
  return useMemo(() => {
    if (!provider || !loaded) {
      return null
    }
    const signedOut = new Set(signedOutIds?.split(','))
    // The row labels read the UI language.
    const rows = recomputeOn([language], () =>
      provider === 'claude'
        ? buildClaudeStatusSwitchGroups(claude.accounts, HOST_TARGET)[0].targets
        : buildCodexStatusSwitchGroups(codex.accounts, HOST_TARGET)[0].targets
    )
    const choices = rows.map((row) => ({
      id: row.id,
      label: row.label,
      detail: row.detail ?? null,
      active: row.active,
      needsSignIn:
        ('needsSignIn' in row && row.needsSignIn === true) ||
        (row.id !== null && signedOut.has(row.id))
    }))
    if (choices.length === 1 && !own) {
      return null
    }
    if (!own) {
      return { provider, choices, chosen: undefined }
    }
    const saved =
      own.accountId === null
        ? null
        : matchBotProviderAccount<AccountIdentity & { needsSignIn?: true }>(
            own,
            (provider === 'claude' ? claude.accounts.accounts : codex.accounts.accounts).filter(
              isHostSavedAccount
            )
          )
    const row = choices.find(({ id }) => id === (saved?.id ?? null))
    const savedSignedOut = saved && (saved.needsSignIn || signedOut.has(saved.id))
    // Claude lists one row for several saved copies of one account, signed in if any copy is.
    const chosen =
      saved === undefined || (!row && savedSignedOut)
        ? null
        : (row ??
          rows.flatMap((merged, index) =>
            'identityIds' in merged && saved && merged.identityIds?.includes(saved.id)
              ? [choices[index]]
              : []
          )[0] ??
          null)
    return { provider, choices, chosen }
  }, [provider, loaded, claude.accounts, codex.accounts, own, signedOutIds, language])
}
