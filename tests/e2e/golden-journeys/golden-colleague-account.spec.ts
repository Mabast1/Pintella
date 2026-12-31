import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  expect,
  type ElectronApplication,
  type Locator,
  type Page
} from '@stablyai/playwright-test'
import { folderWorkspaceKey } from '#shared/workspace/identity/workspace-scope'
import { test } from '../desktop/electron-fixtures/orca-app'
import { getE2ECompletedOnboardingProfile } from '../desktop/electron-fixtures/e2e-completed-onboarding-profile'
import { createRestartSession } from '../desktop/electron-fixtures/orca-restart'
import { installClaudeStubForGolden } from './multi-window/multi-window-bot-golden-setup'

const SLOW = { timeout: 15_000 }
const ACCOUNTS = ['home', 'work', 'spare'] as const
type AccountId = (typeof ACCOUNTS)[number]
const emailOf = (id: AccountId) => `dana@${id}.example`

/** Three saved Claude accounts with their sign-in folders; `home` is the computer's active one. */
function seedAccounts(userDataDir: string, claude: string): (id: AccountId) => string {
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

type Colleague = { id: string; homeKey: string }

async function createColleague(page: Page, name: string): Promise<Colleague> {
  const response = await page.evaluate(
    (name) => window.api.runtime.call({ method: 'bots.create', params: { name, agent: 'claude' } }),
    name
  )
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: bots.create answers with the new bot.
  const { bot } = (response as { result: { bot: { id: string; folderWorkspaceId: string } } })
    .result
  return { id: bot.id, homeKey: folderWorkspaceKey(bot.folderWorkspaceId) }
}

async function colleagueNamed(page: Page, name: string): Promise<Colleague> {
  const response = await page.evaluate(() => window.api.runtime.call({ method: 'bots.list' }))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: bots.list answers with the bots.
  const { bots } = (
    response as { result: { bots: { id: string; name: string; folderWorkspaceId: string }[] } }
  ).result
  const bot = bots.find((entry) => entry.name === name)!
  return { id: bot.id, homeKey: folderWorkspaceKey(bot.folderWorkspaceId) }
}

async function openHomeChat(page: Page, { homeKey }: Colleague): Promise<Locator> {
  await page.evaluate((key) => {
    const store = window.__store!.getState()
    store.setActiveView('terminal')
    store.setActiveWorktree(key)
  }, homeKey)
  const chat = page.locator('[data-native-chat-root="true"]:visible').last()
  await expect(chat.getByRole('textbox')).toBeVisible(SLOW)
  return chat
}

async function send(page: Page, chat: Locator, text: string): Promise<void> {
  await chat.getByRole('textbox').click()
  await page.keyboard.type(text)
  await chat.getByRole('button', { name: 'Send', exact: true }).click()
}

/** The account folder of each chat process the stub started for a colleague, oldest first. */
function chatAccounts(launchLog: string, { id }: Colleague): string[] {
  return readFileSync(launchLog, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line): { args?: string[]; configDir?: string | null } => JSON.parse(line))
    .filter(
      ({ args }) =>
        args?.includes('--permission-prompt-tool=stdio') && args.some((arg) => arg.includes(id))
    )
    .map(({ configDir }) => path.basename(path.dirname(configDir ?? '')))
}

/** Makes a colleague in New bot with an account picked over the models. */
async function createOnAccount(page: Page, name: string, account: AccountId): Promise<void> {
  await page
    .getByRole('button', { name: /^New bot or group|^New colleague/ })
    .first()
    .click()
  await page.getByRole('menuitem', { name: /^New (bot|colleague)$/ }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox', { name: 'Name' }).fill(name)
  await dialog.getByRole('group', { name: 'Agent' }).getByRole('button').click()
  await page.getByRole('button', { name: /^Account: Follow this computer/ }).click()
  await page.getByRole('option', { name: new RegExp(emailOf(account)) }).click()
  await expect(page.getByRole('button', { name: `Account: ${emailOf(account)}` })).toBeVisible(SLOW)
  await page.keyboard.press('Escape')
  await dialog.getByRole('button', { name: /^Create/ }).click()
  await expect(dialog).toBeHidden(SLOW)
}

const activeAccount = (page: Page) =>
  page.evaluate(async () => (await window.api.claudeAccounts.list()).activeAccountId)

test('@golden a colleague keeps its own account through a usage limit and a removed sign-in', async (// oxlint-disable-next-line no-empty-pattern -- manages its own profile
{}, testInfo) => {
  // It sits through a real usage limit until its reset.
  test.setTimeout(240_000)
  const stubRoot = mkdtempSync(path.join(os.tmpdir(), 'orca-colleague-account-e2e-'))
  const stub = installClaudeStubForGolden(stubRoot)
  const session = createRestartSession(testInfo, {
    PATH: `${stub.binDir}${path.delimiter}${process.env.PATH ?? ''}`
  })
  const homeOf = seedAccounts(session.userDataDir, stub.wrapperPath)
  const accountsOf = (colleague: Colleague) => chatAccounts(stub.launchLogPath, colleague)
  let app: ElectronApplication | undefined
  try {
    const launched = await session.launch()
    app = launched.app
    const { page } = launched
    const rex = await createColleague(page, 'Rex')
    const nova = await createColleague(page, 'Nova')
    await createOnAccount(page, 'Iris', 'spare')
    const iris = await colleagueNamed(page, 'Iris')
    await openHomeChat(page, iris)
    await expect.poll(() => accountsOf(iris).at(-1), SLOW).toBe('spare')
    const chat = await openHomeChat(page, nova)
    await expect.poll(() => accountsOf(nova).at(-1), SLOW).toBe('home')
    await expect(chat.getByText('Stub reply.')).toHaveCount(1, SLOW)

    // Chosen in settings, it takes the next message in the chat that is already open.
    await page
      .getByRole('button', { name: /settings/i })
      .last()
      .click()
    await page.getByRole('button', { name: /^Account/ }).click()
    await page.getByRole('radio', { name: new RegExp(emailOf('work')) }).click()
    await expect(page.getByRole('radio', { name: new RegExp(emailOf('work')) })).toBeChecked(SLOW)
    await send(page, chat, 'on my own account')
    await expect(chat.getByText('Stub reply.')).toHaveCount(2, SLOW)
    expect(accountsOf(nova).at(-1)).toBe('work')

    // At its limit only this colleague moves; the computer's account and Rex stay put.
    const limit = path.join(homeOf('work'), 'stub-usage-limit.json')
    const resetsAt = Math.ceil(Date.now() / 1000) + 20
    writeFileSync(limit, JSON.stringify({ resetsAt }))
    await send(page, chat, 'past the limit')
    await expect.poll(() => accountsOf(nova).at(-1), SLOW).toBe('spare')
    await expect(chat.getByText('Stub reply.')).toHaveCount(3, SLOW)
    expect(await activeAccount(page)).toBe('home')
    expect(new Set(accountsOf(rex))).toEqual(new Set(['home']))
    rmSync(limit)

    // Its own account is back after the reset.
    // ast-grep-ignore: test-no-real-time-wait -- The app frees the account when the limit's own reset time passes.
    await page.waitForTimeout(Math.max(0, resetsAt * 1000 - Date.now()) + 1_000)
    await send(page, chat, 'after the reset')
    await expect(chat.getByText('Stub reply.')).toHaveCount(4, SLOW)
    expect(accountsOf(nova).at(-1)).toBe('work')

    // Without its account it stops and offers the choice; it never falls back to another one.
    await page.evaluate(() => window.api.claudeAccounts.remove({ accountId: 'work' }))
    const launches = accountsOf(nova).length
    await send(page, chat, 'after the removal')
    const choose = page.getByRole('button', { name: 'Choose account' }).first()
    await expect(choose).toBeVisible(SLOW)
    expect(accountsOf(nova)).toHaveLength(launches)
    await choose.click()
    await page.getByRole('radio', { name: /^Follow this computer/ }).click()
    await send(page, chat, 'following again')
    await expect(chat.getByText('Stub reply.')).toHaveCount(5, SLOW)
    expect(accountsOf(nova).at(-1)).toBe('home')
  } finally {
    await session.dispose(app)
    rmSync(stubRoot, { recursive: true, force: true })
  }
})
