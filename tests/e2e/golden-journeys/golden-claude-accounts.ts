// Three saved Claude accounts on one computer, and a stub that records which one each chat ran on.
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Locator, Page } from '@stablyai/playwright-test'
import { getE2ECompletedOnboardingProfile } from '../desktop/electron-fixtures/e2e-completed-onboarding-profile'

export const SLOW = { timeout: 15_000 }
const ACCOUNTS = ['home', 'work', 'spare'] as const
export type AccountId = (typeof ACCOUNTS)[number]
export const emailOf = (id: AccountId) => `dana@${id}.example`

/** Three saved Claude accounts with their sign-in folders; `home` is the computer's active one. */
export function seedAccounts(userDataDir: string, claude: string): (id: AccountId) => string {
  const homeOf = (id: AccountId) => path.join(userDataDir, 'claude-profiles', id, 'home')
  for (const id of ACCOUNTS) {
    mkdirSync(homeOf(id), { recursive: true })
    writeFileSync(
      path.join(homeOf(id), '.claude.json'),
      JSON.stringify({ hasCompletedOnboarding: true, oauthAccount: { emailAddress: emailOf(id) } })
    )
    writeFileSync(
      path.join(homeOf(id), '.credentials.json'),
      JSON.stringify({ claudeAiOauth: { accessToken: 'fixture-only' } })
    )
  }
  const profile = getE2ECompletedOnboardingProfile()
  const settings = {
    ...profile.settings,
    sidebarSectionsIntro: 'dismissed',
    unifiedSidebarIntro: 'dismissed',
    nativeChatProviders: { claude: true, codex: true },
    defaultTuiAgent: 'claude',
    claudeCodeThemeSyncOffer: 'settled',
    claudeOAuthUsageEnabled: false,
    agentCmdOverrides: { claude },
    automaticAccountSwitching: true,
    claudeManagedAccounts: ACCOUNTS.map((id) => ({
      id,
      email: emailOf(id),
      managedAuthPath: '',
      authMethod: 'subscription-oauth',
      organizationUuid: null,
      organizationName: null,
      createdAt: 1,
      updatedAt: 1,
      lastAuthenticatedAt: 1
    })),
    providerAccountOrder: { claude: [...ACCOUNTS] },
    activeClaudeManagedAccountId: 'home',
    activeClaudeManagedAccountIdsByRuntime: { host: 'home', wsl: {} }
  }
  writeFileSync(
    path.join(userDataDir, 'orca-data.json'),
    `${JSON.stringify({ ...profile, settings }, null, 2)}\n`
  )
  return homeOf
}

export async function send(page: Page, chat: Locator, text: string): Promise<void> {
  await chat.getByRole('textbox').click()
  await page.keyboard.type(text)
  await chat.getByRole('button', { name: 'Send', exact: true }).click()
}

export const activeAccount = (page: Page) =>
  page.evaluate(async () => (await window.api.claudeAccounts.list()).activeAccountId)
