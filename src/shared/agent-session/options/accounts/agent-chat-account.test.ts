import { describe, expect, it } from 'vitest'
import {
  agentPickerFreshLaunchInputs,
  type AgentPickerDraft
} from '../../../agent-launch/picker/agent-launch-picker'
import { automationLaunchInputs } from '../../../automations/launch/automation-launch-choices'
import { applyAutomationLaunchSetupPatch } from '../../../automations/launch/automation-launch-setup'
import { structuredLaunchRequestedOptions } from '../../../native-chat/input/session-options/native-chat-session-option-defaults'
import {
  agentChatAccountOption,
  decodeAgentChatAccount,
  encodeAgentChatAccount,
  isAgentChatAccounts,
  withAgentChatAccount,
  namesChatAccount
} from './agent-chat-account'

const WORK = 'claude:acct-work'

it.each([
  ['claude:acct-work', { provider: 'claude', accountId: 'acct-work' }],
  ['codex:system', { provider: 'codex', accountId: null }],
  ['codex:default', { provider: 'codex', accountId: undefined }]
] as const)('reads %s back as it was picked', (value, pick) => {
  expect(encodeAgentChatAccount(pick)).toBe(value)
  expect(decodeAgentChatAccount(value)).toEqual(pick)
})

it.each([undefined, '', 'claude', 'claude:', 'gemini:acct', `claude:${'a'.repeat(201)}`])(
  'names no account in %j',
  (value) => expect(decodeAgentChatAccount(value)).toBeNull()
)

it('keeps one account per provider and drops the record with the last one', () => {
  const both = withAgentChatAccount({ claude: 'a' }, { provider: 'codex', accountId: null })
  expect(both).toEqual({ claude: 'a', codex: null })
  expect(isAgentChatAccounts(both)).toBe(true)
  const codex = withAgentChatAccount(both, { provider: 'claude', accountId: undefined })
  expect(codex).toEqual({ codex: null })
  expect(withAgentChatAccount(codex, { provider: 'codex', accountId: undefined })).toBeUndefined()
  expect(agentChatAccountOption(both, 'claude')).toEqual({ providerAccount: 'claude:a' })
  expect(agentChatAccountOption(codex, 'claude')).toEqual({})
})

describe('a new chat', () => {
  const draft: AgentPickerDraft = {
    agent: 'claude',
    surface: 'chat',
    choices: { model: 'opus' },
    account: { provider: 'claude', accountId: 'acct-work' }
  }

  it('opens on the account picked, and a terminal from the same pick never names it', () => {
    const chat = agentPickerFreshLaunchInputs(draft, { surface: 'chat', executionHostId: 'local' })
    expect(chat.chatSessionOptions).toMatchObject({ model: 'opus', providerAccount: WORK })
    expect(chat.sessionOptions).not.toHaveProperty('providerAccount')
    const terminal = agentPickerFreshLaunchInputs(draft, {
      surface: 'terminal',
      executionHostId: 'local'
    })
    expect(JSON.stringify(terminal)).not.toContain('acct-work')
  })

  it('keeps the account when its model is changed before it starts', () => {
    expect(
      structuredLaunchRequestedOptions({
        explicit: { model: 'opus', providerAccount: WORK },
        held: { model: 'haiku' }
      })
    ).toEqual({ model: 'haiku', providerAccount: WORK })
  })
})

describe('an automation', () => {
  const account = (value: string | null) => ({
    agentId: 'claude' as const,
    launchSetupPatch: { surface: 'chat' as const, choices: { options: { providerAccount: value } } }
  })

  it('opens its chats on the account, beside its other choices, until it follows the computer', () => {
    const saved = applyAutomationLaunchSetupPatch(account(WORK), {
      agentId: 'claude',
      launchPreferences: { model: 'opus' }
    })
    const inputs = automationLaunchInputs('claude', saved)
    expect(inputs.chatSessionOptions).toMatchObject({ model: 'opus', providerAccount: WORK })
    expect(inputs.sessionOptions).not.toHaveProperty('providerAccount')
    const cleared = applyAutomationLaunchSetupPatch(account(null), { ...saved, agentId: 'claude' })
    expect(automationLaunchInputs('claude', cleared).chatSessionOptions).toEqual({ model: 'opus' })
  })

  it('drops the account with the agent it belongs to', () => {
    const saved = applyAutomationLaunchSetupPatch(account(WORK))
    const moved = applyAutomationLaunchSetupPatch({ agentId: 'codex' as const }, saved)
    expect(JSON.stringify(moved)).not.toContain('acct-work')
  })
})

it('finds the account in either set of launch options', () => {
  const account = { providerAccount: 'claude:acct-work' }
  expect(namesChatAccount({ sessionOptions: account, chatOptions: { model: 'opus' } })).toBe(true)
  expect(namesChatAccount({ sessionOptions: { model: 'opus' }, chatOptions: account })).toBe(true)
  expect(namesChatAccount({ sessionOptions: { model: 'opus' } })).toBe(false)
})
