import { mkdtempSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, type Page } from '@stablyai/playwright-test'
import type { GlobalSettings } from '../../../src/shared/settings/global-settings-types'
import { test } from '../desktop/electron-fixtures/orca-app'
import { pickWorkRole } from '../desktop/renderer-probes/onboarding-navigation'
import { waitForSessionReady } from '../desktop/renderer-probes/store'

test.use({ dismissOnboarding: false, seedTestRepo: false, screenshot: 'off' })

async function finishWelcomeFlow(page: Page): Promise<void> {
  const modal = page.locator('[data-onboarding-modal]')
  await expect(modal).toBeVisible({ timeout: 30_000 })
  while ((await modal.count()) > 0) {
    const title = await modal.getByRole('heading').first().innerText()
    await modal
      .locator('footer')
      .getByRole('button', { name: /^(Continue|Add your first project)\b/ })
      .click()
    await expect(modal.getByRole('heading', { name: title, exact: true })).toHaveCount(0)
  }
}

/** Tab kinds in the active project, e.g. ['agent-session'] for a chat or ['terminal']. */
function activeTabKinds(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const state = window.__store!.getState()
    const tabs = state.activeWorktreeId ? state.unifiedTabsByWorktree[state.activeWorktreeId] : []
    return (tabs ?? []).map((tab) => tab.contentType)
  })
}

async function expectOpensInChat(page: Page, projectPath: string): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => window.__store!.getState().activeWorktreeId ?? ''))
    .toContain(projectPath)
  await expect.poll(() => activeTabKinds(page), { timeout: 20_000 }).toEqual(['agent-session'])
}

const NON_DEVELOPER_ROLES = ['engineering', 'design', 'sales', 'finance', 'it', 'other'] as const

for (const role of NON_DEVELOPER_ROLES) {
  const tag = role === 'engineering' ? ' @golden' : ''
  test(`simple mode (${role}) starts on the start screen and opens projects in chat${tag}`, async ({
    orcaPage
  }) => {
    await waitForSessionReady(orcaPage)
    await pickWorkRole(orcaPage, role)
    await finishWelcomeFlow(orcaPage)
    const saved = await orcaPage.evaluate(async () => {
      const settings = await window.api.settings.get()
      return [settings.workMode, settings.agentDefaultSurface]
    })
    expect(saved).toEqual(['simple', 'chat'])

    // The starter "Home" project is gone, so nothing opens a terminal.
    await expect
      .poll(() => orcaPage.evaluate(() => window.__store!.getState().repos.length))
      .toBe(0)
    // The welcome flow ends on Add a project; closing it shows the start screen.
    const addProject = orcaPage.getByRole('dialog', { name: 'Add a project' })
    await expect(addProject).toBeVisible()
    await orcaPage.keyboard.press('Escape')
    await expect(addProject).toHaveCount(0)
    await expect(orcaPage.locator('[data-pintella-pmark]')).toBeVisible()
    await expect(orcaPage.locator('.xterm')).toHaveCount(0)

    // New project: a new empty folder opens in a chat.
    await orcaPage.getByRole('button', { name: 'New project', exact: true }).click()
    await orcaPage.getByRole('textbox', { name: 'Name' }).fill(`${role} tower`)
    await orcaPage.getByRole('button', { name: 'Create project', exact: true }).click()
    await expectOpensInChat(orcaPage, `${role} tower`)

    // Open a folder (what the folder picker hands the dialog): it opens in a chat too.
    const folder = mkdtempSync(path.join(os.tmpdir(), `${role} drawings `))
    writeFileSync(path.join(folder, 'Spec.md'), '# Spec\n')
    await orcaPage.evaluate(
      (paths) =>
        window.__store!.getState().openModal('add-repo', {
          entryRequest: { id: Date.now(), kind: 'picked-local-paths', paths, hostId: 'local' }
        }),
      [folder]
    )
    await expectOpensInChat(orcaPage, path.basename(folder))
    await expect(orcaPage.locator('.xterm')).toHaveCount(0)
  })
}

test('simple mode opens a chat even with no usable default agent', async ({ orcaPage }) => {
  await waitForSessionReady(orcaPage)
  await pickWorkRole(orcaPage, 'engineering')
  await finishWelcomeFlow(orcaPage)
  // Auto, Blank Terminal and a turned-off default all fall back to a built-in chat, never a shell.
  const cases: Partial<GlobalSettings>[] = [
    { defaultTuiAgent: null },
    { defaultTuiAgent: 'blank' },
    { defaultTuiAgent: 'claude', disabledTuiAgents: ['claude'] }
  ]
  for (const [index, settings] of cases.entries()) {
    await orcaPage.evaluate(
      (updates) => window.__store!.getState().updateSettings(updates),
      settings
    )
    await orcaPage.evaluate(
      (id) =>
        window.__store!.getState().openModal('add-repo', {
          entryRequest: { id, kind: 'create', hostId: null }
        }),
      Date.now()
    )
    const name = `fallback ${index}`
    await orcaPage.getByRole('textbox', { name: 'Name' }).fill(name)
    await orcaPage.getByRole('button', { name: 'Create project', exact: true }).click()
    await expectOpensInChat(orcaPage, name)
  }
  await expect(orcaPage.locator('.xterm')).toHaveCount(0)
})
