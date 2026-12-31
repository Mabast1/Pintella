import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../../shared/bot-types'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import type { StructuredAgentSessionHost } from '../../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { setStructuredAgentSessionHost } from '../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { agentSessionRecordFixture } from '../../../../native-chat/testing/agent-session-record-test-fixture'
import {
  closeTestAgentSessionDatabase,
  openTestAgentSessionRecordStore
} from '../../../agent-session/records/agent-session-record-store-test-harness'
import { seedTestAgentSessionRecordStore } from '../../../agent-session/records/agent-session-record-store-persistence.test-fixture'
import type { OrcaRuntimeService } from '../../../orca-runtime'
import { DESKTOP_RPC_CALLER, LOCAL_CLI_RPC_CALLER } from '../../callers/rpc-caller-identity'
import { RpcDispatcher } from '../../dispatcher'
import { noClientBrowserPages } from '../../testing/no-client-browser-pages.test-fixtures'
import { AUTOMATION_METHODS } from './automations'

vi.mock('../../../automation-saved-card', () => ({ recordAutomationSavedCard: () => {} }))
// Who asks in the turn has its own tests; here the colleague works for its owner.
vi.mock('../../../../bots/turns/bot-read-for', async (original) => ({
  ...(await original<object>()),
  whomCallerWorksFor: async () => ({ kind: 'owner' })
}))

const CHAT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const PROJECT_CHAT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

const hourly = {
  name: 'Watch shop orders',
  prompt: 'Check the shop orders and tell me about odd ones',
  agentId: 'codex',
  bot: { botId: 'bot-1', runsIn: 'new', resultsTo: 'chat' },
  workspaceMode: 'existing',
  rrule: 'FREQ=HOURLY;BYMINUTE=0',
  dtstart: 1
}

describe('automations a colleague makes to run again and again', () => {
  let bot: Pick<Bot, 'id' | 'name' | 'agent' | 'folderWorkspaceId'>
  const createAutomation = vi.fn(async (input: object) => ({ ...input, id: 'auto-1' }))
  const updateAutomation = vi.fn(async (_id: string, updates: object) => ({
    ...hourly,
    ...updates,
    id: 'auto-1'
  }))
  let current: object

  let directory = ''

  beforeEach(async () => {
    vi.clearAllMocks()
    bot = { id: 'bot-1', name: 'Axel', agent: 'codex', folderWorkspaceId: 'bot-home' }
    current = { ...hourly, id: 'auto-1', enabled: false }
    directory = await mkdtemp(join(tmpdir(), 'orca-automation-owner-press-'))
    await seedTestAgentSessionRecordStore(directory, {
      records: [
        agentSessionRecordFixture({
          sessionId: CHAT,
          location: { workspaceId: folderWorkspaceKey('bot-home') }
        }),
        agentSessionRecordFixture({ sessionId: PROJECT_CHAT })
      ]
    })
    const store = await openTestAgentSessionRecordStore(directory)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The gate reads only the record store.
    setStructuredAgentSessionHost({ deps: { store } } as unknown as StructuredAgentSessionHost)
  })
  afterEach(async () => {
    setStructuredAgentSessionHost(null)
    closeTestAgentSessionDatabase(directory)
    await rm(directory, { recursive: true, force: true })
  })

  const send = (method: string, params: object, caller = LOCAL_CLI_RPC_CALLER) => {
    const fields = {
      parts: {
        host: { getRuntimeId: () => 'test-runtime' },
        browser: noClientBrowserPages,
        orchestration: { getExistingOrchestrationDb: () => null, getOrchestrationDb: () => null },
        bots: {
          records: { list: () => [bot], shareRoles: { teamOf: () => null } },
          lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
          getConnectorCloud: () => null
        },
        commands: {
          automations: {
            listRunsByAutomation: () => new Map(),
            ownerPrecondition: () => null,
            show: () => current,
            create: createAutomation,
            update: updateAutomation
          }
        }
      }
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: These methods reach only the fields above.
    const runtime = fields as unknown as OrcaRuntimeService
    return new RpcDispatcher({ runtime, methods: AUTOMATION_METHODS }).dispatch(
      { id: '1', authToken: 't', method, params },
      { caller }
    )
  }
  const create = (extra: object = {}, caller = LOCAL_CLI_RPC_CALLER) =>
    send('automation.create', { ...hourly, callerSessionId: CHAT, ...extra }, caller)

  it('saves nothing and points to a standing instruction first', async () => {
    const response = await create()
    expect(response).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining('standing instruction') }
    })
    expect(createAutomation).not.toHaveBeenCalled()
  })

  it('saves a routine one switched off, whatever it asked, and says who turns it on', async () => {
    const response = await create({ routine: true, enabled: true })
    expect(response).toMatchObject({
      ok: true,
      result: { awaitsOwner: expect.stringContaining('until your owner turns it on') }
    })
    expect(createAutomation.mock.calls[0]?.[0]).toMatchObject({ enabled: false })
    expect(createAutomation.mock.calls[0]?.[0]).not.toHaveProperty('routine')
  })

  it('holds one that names no colleague but was made from its chat', async () => {
    expect(await create({ bot: undefined })).toMatchObject({ ok: false })
    expect(createAutomation).not.toHaveBeenCalled()
  })

  it('leaves waits, reminders, people, project chats and other agents as they were', async () => {
    const asked = [
      await create({ once: { by: 4_000_000_000_000 }, enabled: true }),
      await create({ enabled: true }, DESKTOP_RPC_CALLER),
      await create({ enabled: true, callerSessionId: PROJECT_CHAT }),
      await create({ enabled: true, callerSessionId: undefined })
    ]
    bot = { ...bot, agent: 'cursor' }
    asked.push(await create({ enabled: true }))
    expect(asked.map(({ ok }) => ok)).toEqual([true, true, true, true, true])
    for (const [input] of createAutomation.mock.calls) {
      expect(input).toMatchObject({ enabled: true })
    }
  })

  it('lets only the owner turn one on', async () => {
    const turnOn = { id: 'auto-1', updates: { enabled: true }, callerSessionId: CHAT }
    expect(await send('automation.update', turnOn)).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining('Only your owner can turn') }
    })
    expect(updateAutomation).not.toHaveBeenCalled()
    expect(
      await send(
        'automation.update',
        { id: 'auto-1', updates: { enabled: true } },
        DESKTOP_RPC_CALLER
      )
    ).toMatchObject({ ok: true })
  })

  it('still lets a colleague change or pause one that is on', async () => {
    current = { ...hourly, id: 'auto-1', enabled: true }
    const change = { id: 'auto-1', updates: { enabled: false }, callerSessionId: CHAT }
    expect(await send('automation.update', change)).toMatchObject({ ok: true })
  })
})
