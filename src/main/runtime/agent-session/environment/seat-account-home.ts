import type { GlobalSettings } from '#shared/settings/global-settings-types'
import {
  agentSessionAccountHome,
  type AgentSessionAccountHome
} from '#shared/agent-session/lifecycle/accounts/agent-session-account-home'
import type { AccountSeat } from '../../../providers/accounts/account-seat'
import { getClaudeProfileRouter } from '../../../claude-accounts/profiles/routing/claude-profile-installed-router'
import { claudeAccountHomeAsync } from '../../../claude-accounts/profiles/routing/claude-profile-routed-home'
import { CLAUDE_STRUCTURED_AGENT } from '../../../claude/structured/claude-structured-agent-definition'
import { getSystemCodexHomePath } from '../../../codex/configuration/homes/codex-home-paths'
import { CODEX_STRUCTURED_AGENT } from '../../../codex/structured/launch/codex-structured-agent-definition'

/** The home a chat on this seat launches in, whatever account the host has selected; null when the
 *  account has none here. */
export async function seatAccountHome(
  { provider, accountId }: Pick<AccountSeat, 'provider' | 'accountId'>,
  launchEnv: Readonly<Record<string, string>>,
  settings: Partial<Pick<GlobalSettings, 'codexManagedAccounts'>>,
  availability: 'checked' | 'identity' = 'checked'
): Promise<AgentSessionAccountHome | null> {
  if (provider === 'codex') {
    const path =
      accountId === null
        ? getSystemCodexHomePath()
        : settings.codexManagedAccounts?.find((account) => account.id === accountId)
            ?.managedHomePath
    return path ? agentSessionAccountHome(CODEX_STRUCTURED_AGENT, path) : null
  }
  const router = getClaudeProfileRouter()
  if (!router) {
    return null
  }
  const home =
    accountId === null
      ? null
      : await claudeAccountHomeAsync(
          router,
          { accountId, home: router.accountHome(accountId) },
          availability
        )
  return agentSessionAccountHome(
    CLAUDE_STRUCTURED_AGENT,
    home ?? (launchEnv.CLAUDE_CONFIG_DIR?.trim() || router.systemDefaultHome())
  )
}
