import { expect, it } from 'vitest'
import type { AgentPickerDraft } from '#shared/agent-launch/picker/agent-launch-picker'
import type { AutomationDraft } from './AutomationEditorDialog'
import { pickAutomationLaunch } from './automation-launch-draft'

const draft: AutomationDraft = {
  name: 'Nightly checks',
  prompt: 'Run checks',
  agentId: 'claude',
  extraAgentArgs: '',
  bot: null,
  projectId: 'repo-1',
  workspaceMode: 'new_per_run',
  workspaceId: '',
  baseBranch: 'main',
  precheckCommand: '',
  precheckTimeoutSeconds: '60',
  preset: 'weekdays',
  time: '09:00',
  dayOfWeek: '1',
  customSchedule: '',
  savedSchedule: null,
  missedRunGraceMinutes: '720',
  scheduleWarning: null
}
const picked = (account?: AgentPickerDraft['account']): AgentPickerDraft => ({
  agent: 'claude',
  surface: 'chat',
  choices: {},
  ...(account ? { account } : {})
})

it('saves the account picked for its chats, changes nothing on the same pick, and clears it', () => {
  const work = picked({ provider: 'claude', accountId: 'work' })
  const saved = pickAutomationLaunch(draft, 'claude', work, undefined, true, 'chat')
  expect(saved.launchPreferences?.options).toEqual({ providerAccount: 'claude:work' })
  expect(saved.launchSetupPatch?.choices?.options).toEqual({ providerAccount: 'claude:work' })
  expect(pickAutomationLaunch(saved, 'claude', work, undefined, true, 'chat')).toBe(saved)
  const cleared = pickAutomationLaunch(saved, 'claude', picked(), undefined, true, 'chat')
  expect(cleared.launchPreferences?.options).toEqual({ providerAccount: null })
  const codex = { ...picked(), agent: 'codex' as const }
  const moved = pickAutomationLaunch(saved, 'codex', codex, undefined, true, 'chat')
  expect(JSON.stringify(moved)).not.toContain('claude:work')
})

it('leaves an older host’s automation without one', () => {
  const work = picked({ provider: 'claude', accountId: 'work' })
  expect(pickAutomationLaunch(draft, 'claude', work, undefined, false, 'chat')).toBe(draft)
})
