import { expect, it, vi } from 'vitest'
import type { RuntimeClient } from '../runtime/client'
import { getAutomationAccountPatch } from '../automations/automation-account-flag'
import type { HandlerContext } from '../dispatch/dispatch'
import { CHAT_HANDLERS } from './chat'
import { AUTOMATION_HANDLERS } from '../automations/automations'
import { clientCapabilitiesFor } from '../runtime/connection/websocket-transport'
import { formatChatAccount, withChatAccountFlag } from './chat-account'

const HOST = ['agent-session.chat-account.v1', 'automations.launch-setup.v1']

function context(flags: Record<string, string>, agent = 'claude', automation?: object) {
  const call = vi.fn(async (method: string, params?: object): Promise<{ result: object }> => {
    switch (method) {
      case 'accounts.list':
        return {
          result: {
            claude: { accounts: [{ id: 'acct-work', email: 'dana@work.example' }] },
            codex: { accounts: [] }
          }
        }
      case 'status.get':
        return { result: { capabilities: HOST } }
      case 'automation.show':
      case 'automation.update':
        return { result: { automation } }
      default:
        return { result: { agent, accounts: {}, botId: null, offered: true, ...params } }
    }
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these commands use only client.call.
  const client = { call, isRemote: false } as unknown as RuntimeClient
  const ctx: HandlerContext = {
    flags: new Map(Object.entries(flags)),
    client,
    cwd: '/',
    json: true
  }
  return { call, ctx }
}

it('changes a chat by the email of a saved account, and back with default', async () => {
  vi.spyOn(process.stdout, 'write').mockReturnValue(true)
  vi.spyOn(console, 'log').mockReturnValue(undefined)
  const work = context({ session: 'chat-1', account: 'dana@work.example' })
  await CHAT_HANDLERS['chat account'](work.ctx)
  expect(work.call).toHaveBeenLastCalledWith('agentSession.setAccount', {
    sessionId: 'chat-1',
    provider: 'claude',
    accountId: 'acct-work'
  })
  const follow = context({ session: 'chat-1', account: 'default' })
  await CHAT_HANDLERS['chat account'](follow.ctx)
  expect(follow.call).toHaveBeenLastCalledWith('agentSession.setAccount', {
    sessionId: 'chat-1',
    provider: 'claude',
    accountId: undefined
  })
  const read = context({ session: 'chat-1' })
  await CHAT_HANDLERS['chat account'](read.ctx)
  expect(read.call).toHaveBeenCalledTimes(1)
  const other = context({ session: 'chat-1', account: 'default' }, 'gemini')
  await expect(CHAT_HANDLERS['chat account'](other.ctx)).rejects.toThrow('runs on gemini')
})

it('says which account a chat is on', () => {
  const state = { agent: 'claude', accounts: {}, botId: null, offered: true }
  expect(formatChatAccount(state)).toContain('default')
  expect(formatChatAccount({ ...state, accounts: { claude: null } })).toContain('system')
  expect(formatChatAccount({ ...state, accounts: { claude: 'acct-work' } })).toContain('acct-work')
  expect(formatChatAccount({ ...state, botId: 'scout' })).toContain('bot set --account')
})

it('launches a chat on the account, with its model, and never a terminal', async () => {
  const { ctx } = context({ account: 'dana@work.example' })
  const launch = { agent: 'claude' as const, sessionOptions: { model: 'opus' } }
  expect(await withChatAccountFlag(ctx, launch, HOST)).toEqual({
    ...launch,
    surface: 'chat',
    sessionOptions: { model: 'opus', providerAccount: 'claude:acct-work' }
  })
  await expect(withChatAccountFlag(ctx, { ...launch, surface: 'terminal' }, HOST)).rejects.toThrow(
    'only for a chat'
  )
  await expect(withChatAccountFlag(ctx, launch, [])).rejects.toThrow('Update Orca')
})

it('saves an automation as chats on the account, only where a run can keep it', async () => {
  const { ctx } = context({ account: 'dana@work.example' })
  const patch = getAutomationAccountPatch(ctx)
  expect(await patch(ctx.client, { agentId: 'claude' })).toEqual({
    surface: 'chat',
    choices: { options: { providerAccount: 'claude:acct-work' } }
  })
  await expect(patch(ctx.client, { agentId: 'gemini' })).rejects.toThrow('for automations on')
  await expect(patch(ctx.client, { agentId: 'claude', reuseSession: true })).rejects.toThrow(
    'fresh session'
  )
  await expect(
    patch(ctx.client, { agentId: 'claude', extraAgentArgs: '--model opus' })
  ).rejects.toThrow('no extra agent arguments')
  const follow = context({ account: 'default' })
  expect(
    await getAutomationAccountPatch(follow.ctx)(follow.ctx.client, { agentId: 'claude' })
  ).toEqual({ choices: { options: { providerAccount: null } } })
})

it('asks a remote host about a chat account the way it asks about a chat', () => {
  const chat = clientCapabilitiesFor('agent.read')
  expect(clientCapabilitiesFor('agentSession.account')).toEqual(chat)
  expect(clientCapabilitiesFor('agentSession.setAccount')).toEqual(chat)
  expect(clientCapabilitiesFor('status.get')).not.toEqual(chat)
})

it.each([
  ['keeps a saved model', { extraAgentArgs: '--model opus' }, {}, undefined],
  [
    'clears saved arguments in the same change',
    { extraAgentArgs: '--verbose' },
    { 'extra-agent-args': '' },
    { kind: 'legacy-extras', value: '' }
  ]
])('gives an automation an account and %s', async (_name, saved, flags, args) => {
  vi.spyOn(process.stdout, 'write').mockReturnValue(true)
  vi.spyOn(console, 'log').mockReturnValue(undefined)
  const automation = {
    id: 'a1',
    agentId: 'claude',
    reuseSession: false,
    ...saved,
    ...(args
      ? {}
      : {
          launchSetup: {
            surface: 'terminal',
            choices: { agent: 'claude', options: { model: 'opus' } },
            arguments: { kind: 'inherit' }
          }
        })
  }
  const { call, ctx } = context(
    { id: 'a1', account: 'dana@work.example', ...flags },
    'claude',
    automation
  )
  await AUTOMATION_HANDLERS['automations edit'](ctx)
  const update = call.mock.calls.find(([method]) => method === 'automation.update')?.[1]
  expect(update).toMatchObject({
    updates: {
      launchSetupPatch: {
        surface: 'chat',
        choices: { options: { providerAccount: 'claude:acct-work' } },
        ...(args ? { arguments: args } : {})
      }
    }
  })
  expect(update).not.toHaveProperty('updates.extraAgentArgs')
})
