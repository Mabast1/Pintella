import { afterEach, expect, it, vi } from 'vitest'
import { DECLARED_RPC_CALLERS } from '../../../callers/declared-rpc-callers.generated'
import { setStructuredAgentSessionHost } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { HOST_TEST_LOCATION } from '../../../../../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import { applyAgentSessionRecordCommand } from '../../../../agent-session/records/agent-session-record-command'
import {
  call,
  clearStructuredHostStub,
  hostStub
} from '../protocol/structured-agent-session-rpc.test-fixture'
import { SESSION } from '../protocol/structured-agent-session-rpc-client.test-fixture'
import { STRUCTURED_AGENT_SESSION_ACCOUNT_METHODS } from './structured-agent-session-account'

afterEach(clearStructuredHostStub)

function open(patch: Record<string, unknown> = {}, botId: string | null = null) {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the account methods read only these fields.
  let record = {
    sessionId: SESSION,
    provider: 'claude',
    location: HOST_TEST_LOCATION,
    ...patch
  } as never as Parameters<typeof applyAgentSessionRecordCommand>[0]
  const host = hostStub()
  const store = {
    getRecord: () => record,
    updateRecord: vi.fn(async (_id: string, command: never) => {
      record = applyAgentSessionRecordCommand(record, command).record
      return record
    })
  }
  Object.assign(host, { deps: { store } })
  setStructuredAgentSessionHost(host)
  const settings = { claudeManagedAccounts: [{ id: 'work' }, { id: 'old', signedOutAt: 5 }] }
  const send = (method: string, params: object) =>
    call(
      method,
      { sessionId: SESSION, ...params },
      undefined,
      {
        parts: {
          host: {
            getRuntimeId: () => 'host',
            requireStore: () => ({ getSettings: () => settings })
          },
          chatHost: {
            ensureStructuredAgentSessionHost: async () => undefined,
            accountSeats: { botOf: () => (botId ? { id: botId } : undefined) }
          }
        }
      },
      STRUCTURED_AGENT_SESSION_ACCOUNT_METHODS
    )
  return { send, store }
}

const set = 'agentSession.setAccount'

it('keeps the account on the chat and gives it back to the computer', async () => {
  const { send } = open()
  expect(await send('agentSession.account', {})).toMatchObject({
    result: { agent: 'claude', accounts: {}, botId: null, offered: true }
  })
  expect(await send(set, { provider: 'claude', accountId: 'work' })).toMatchObject({
    result: { accounts: { claude: 'work' } }
  })
  expect(await send(set, { provider: 'claude' })).toMatchObject({ result: { accounts: {} } })
})

it.each([
  ['a removed account', {}, null, 'gone', 'No saved claude account'],
  ['a signed-out account', {}, null, 'old', 'signed out'],
  ["a colleague's chat", {}, 'scout', 'work', "runs on the bot's account"],
  [
    'another machine',
    { location: { ...HOST_TEST_LOCATION, executionHostId: 'ssh:box' } },
    null,
    'work',
    'runs directly on this computer'
  ]
])('refuses %s', async (_case, patch, botId, accountId, message) => {
  const { send, store } = open(patch, botId)
  const answer = await send(set, { provider: 'claude', accountId })
  expect(answer).toMatchObject({ ok: false, error: { code: 'invalid_argument' } })
  expect(JSON.stringify(answer)).toContain(message)
  expect(store.updateRecord).not.toHaveBeenCalled()
})

it('never answers a phone or a teammate', () => {
  for (const method of ['agentSession.account', 'agentSession.setAccount'] as const) {
    expect(DECLARED_RPC_CALLERS[method]).toEqual({ phone: 'refused', teammate: 'refused' })
  }
})
