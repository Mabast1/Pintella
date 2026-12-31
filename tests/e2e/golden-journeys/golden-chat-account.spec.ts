import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, type ElectronApplication, type Page } from '@stablyai/playwright-test'
import { test } from '../desktop/electron-fixtures/orca-app'
import { createRestartSession } from '../desktop/electron-fixtures/orca-restart'
import { waitForActiveWorktree, waitForSessionReady } from '../desktop/renderer-probes/store'
import { cleanupTestRepository } from '../global-teardown'
import { createSeededTestRepo } from '../workspaces/repository-fixtures/seeded-test-repo'
import { dismissSetupScriptPrompts } from '../workspaces/sidebar/sidebar-setup-prompt'
import {
  activeAccount,
  emailOf,
  seedAccounts,
  send,
  SLOW,
  type AccountId
} from './golden-claude-accounts'
import { installClaudeStubForGolden } from './multi-window/multi-window-bot-golden-setup'
import { attachGitRepo } from './multi-window/multi-window-golden-steps'

/** The account folder of each chat process the stub started, oldest first. */
function chatAccounts(launchLog: string): string[] {
  return readFileSync(launchLog, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line): { args?: string[]; configDir?: string | null } => JSON.parse(line))
    .filter(({ args }) => args?.includes('--permission-prompt-tool=stdio'))
    .map(({ configDir }) => path.basename(path.dirname(configDir ?? '')))
}

const accountRow = (page: Page) => page.getByRole('button', { name: /^Account: / })

async function pickAccount(page: Page, account: AccountId): Promise<void> {
  await accountRow(page).click(SLOW)
  await page.getByRole('option', { name: new RegExp(emailOf(account)) }).click()
  await expect(accountRow(page)).toHaveAccessibleName(`Account: ${emailOf(account)}`, SLOW)
}

/** A form's agent picker offers accounts for a chat, and none for a terminal. */
async function expectAccountRowForChats(page: Page): Promise<void> {
  const form = page.getByRole('dialog').first()
  const trigger = form
    .getByRole('button', { name: /^Select agent, Claude/ })
    .or(form.getByRole('combobox', { name: /Claude|agent/i }))
    .first()
  const opensIn = (name: string) => page.getByRole('radio', { name, exact: true }).last()
  await trigger.click()
  await expect(opensIn('Terminal')).toBeVisible(SLOW)
  await expect(accountRow(page)).toHaveCount(0)
  // Choosing where it opens closes the picker.
  await opensIn('Chat').click()
  await expect(opensIn('Chat')).toHaveCount(0)
  await trigger.click()
  await expect(accountRow(page)).toHaveAccessibleName('Account: Follow this computer', SLOW)
  await page.keyboard.press('Escape')
  await expect(opensIn('Chat')).toHaveCount(0)
}

test('@golden a chat runs on the account picked for it and leaves the computer on its own', async (// oxlint-disable-next-line no-empty-pattern -- manages its own profile
{}, testInfo) => {
  test.setTimeout(240_000)
  const stubRoot = mkdtempSync(path.join(os.tmpdir(), 'orca-chat-account-e2e-'))
  const repoPath = createSeededTestRepo({ publishPath: false })
  const stub = installClaudeStubForGolden(stubRoot)
  const session = createRestartSession(testInfo, {
    PATH: `${stub.binDir}${path.delimiter}${process.env.PATH ?? ''}`
  })
  seedAccounts(session.userDataDir, stub.wrapperPath)
  const latestAccount = () => chatAccounts(stub.launchLogPath).at(-1)
  let app: ElectronApplication | undefined
  try {
    const launched = await session.launch()
    app = launched.app
    const { page } = launched
    await waitForSessionReady(page)
    await attachGitRepo(page, repoPath)
    await dismissSetupScriptPrompts(page)
    await waitForActiveWorktree(page)

    // Picked in the new tab menu, before the chat exists.
    await page.getByRole('button', { name: 'New tab' }).first().click()
    await page
      .getByRole('menuitem', { name: /^Claude/ })
      .first()
      .hover()
    await page.keyboard.press('ArrowRight')
    await page.getByRole('button', { name: /^Claude, / }).click(SLOW)
    await pickAccount(page, 'work')
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Launch chat' }).click()
    const chat = page.locator('[data-native-chat-root="true"]:visible').last()
    await expect(chat.getByRole('textbox')).toBeVisible(SLOW)
    await send(page, chat, 'on the picked account')
    await expect(chat.getByText('Stub reply.')).toHaveCount(1, SLOW)
    expect(latestAccount()).toBe('work')

    // Changed inside the chat, it takes the next message.
    const model = chat.getByRole('button', { name: /\bClaude$/ })
    await model.click()
    await expect(accountRow(page)).toHaveAccessibleName(`Account: ${emailOf('work')}`, SLOW)
    await pickAccount(page, 'spare')
    await page.keyboard.press('Escape')
    await send(page, chat, 'on another account')
    await expect(chat.getByText('Stub reply.')).toHaveCount(2, SLOW)
    expect(latestAccount()).toBe('spare')
    expect(await activeAccount(page)).toBe('home')

    // The other windows that start a chat offer the same row, for chats only.
    await page.getByRole('button', { name: 'New workspace' }).first().click()
    const dialog = page.getByRole('dialog')
    await expectAccountRowForChats(page)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await page.getByRole('button', { name: 'Automations' }).first().click()
    await page.getByRole('button', { name: 'New Automation' }).click()
    await expectAccountRowForChats(page)
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await page.getByRole('button', { name: 'Discard' }).click()
    await expect(dialog).toHaveCount(0)
    await page.evaluate(() => window.__store!.getState().setActiveView('terminal'))
    await page.getByRole('button', { name: 'Hand Off to Agent' }).last().click()
    await expectAccountRowForChats(page)
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)

    // The start page makes a workspace first, and its chat still opens on the account picked.
    await page.evaluate(async () => {
      const store = window.__store!.getState()
      await store.updateSettings({ experimentalUnifiedSidebar: true })
      store.openStartPage({ startsWorkspace: true })
    })
    await expect(page.getByText('What should we work on?')).toBeVisible(SLOW)
    await page.getByRole('button', { name: /^Select agent, Claude/ }).click()
    const opensInChat = page.getByRole('radio', { name: 'Chat', exact: true })
    await expect(opensInChat).toBeVisible(SLOW)
    await expect(accountRow(page)).toHaveCount(0)
    await opensInChat.click()
    await accountRow(page).click(SLOW)
    await page.getByRole('menuitemradio', { name: new RegExp(emailOf('work')) }).click()
    await expect(accountRow(page)).toHaveAccessibleName(`Account: ${emailOf('work')}`, SLOW)
    await page.keyboard.press('Escape')
    await expect(accountRow(page)).toHaveCount(0)
    await page
      .getByRole('textbox', { name: /Describe a task|prompt|message/i })
      .last()
      .click()
    await page.keyboard.type('from the start page')
    await page.keyboard.press('Enter')
    await expect.poll(latestAccount, SLOW).toBe('work')
    expect(await activeAccount(page)).toBe('home')
  } finally {
    await session.dispose(app)
    cleanupTestRepository(repoPath)
    rmSync(stubRoot, { recursive: true, force: true })
  }
})
