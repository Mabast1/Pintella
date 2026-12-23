import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { agentSessionAccountHome } from '../../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { agentSessionRecordFixture } from '../../../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import { SessionMcpTools } from '../../../mcp-servers/session-mcp-tools'
import { NO_LINKED_SKILLS } from '../../../native-chat/native-chat-skill-roots'
import { openCodexThread } from '../threads/codex-structured-thread-open'
import { CODEX_STRUCTURED_AGENT } from './codex-structured-agent-definition'
import { codexStructuredLaunchPart } from './codex-structured-launch-resolution'

const SCHEDULERS_OFF = {
  'apps.connector_openai_automations.enabled': false,
  'apps.connector_20205bf7d4e99a89d7154bb849718324.tools.create_schedule.enabled': false
}
const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

async function resolve(bot: { botId: string; folder: string } | null) {
  const root = mkdtempSync(join(tmpdir(), 'codex-colleague-'))
  roots.push(root)
  const tools = await SessionMcpTools.for(
    { grant: async () => ({ origin: 'http://127.0.0.1:1', token: 'fixture-token' }) },
    { bot, agent: 'codex' },
    {}
  )
  const record = {
    ...agentSessionRecordFixture(),
    provider: 'codex',
    providerHandleChain: [],
    accountHome: agentSessionAccountHome(CODEX_STRUCTURED_AGENT, join(root, 'account'))
  }
  const { launch } = await codexStructuredLaunchPart({
    resolveLaunchArgs: () => [],
    savedSession: { hasProviderTurn: async () => false },
    resolveCommand: () => ({ command: 'codex', prefixArgs: [] })
  })(
    {
      record,
      launchDirectory: async () => root,
      baseEnvironment: async () => ({}),
      launchEnv: () => ({}),
      environment: async () => ({}),
      visuals: async () => null,
      instructions: async () => null,
      toolServers: async () => tools,
      linkedSkills: async () => NO_LINKED_SKILLS,
      ownSkills: async () => [],
      linkedSkillsRefused: () => {},
      commandSettings: () => ({}),
      readOnly: null,
      toolFree: false
    },
    {
      sessionId: record.sessionId,
      workspaceId: record.location.workspaceId,
      hostId: record.location.executionHostId,
      agent: 'codex',
      providerHandle: null
    }
  )
  return launch
}

describe("a Codex colleague's launch", () => {
  it("turns ChatGPT's own schedulers off for a colleague, and leaves other chats alone", async () => {
    expect((await resolve({ botId: 'bot-1', folder: '/home' })).threadConfig).toEqual(
      SCHEDULERS_OFF
    )
    expect((await resolve(null)).threadConfig).toBeUndefined()
  })
})

describe('reopening a thread before its first turn', () => {
  const open = async (launch: {
    supersedeIfUnsaved?: boolean
    developerInstructions?: string
    ephemeral?: boolean
  }) => {
    const calls: { method: string; params?: Record<string, unknown> }[] = []
    const opened = await openCodexThread(
      {
        request: async (method: string, params?: Record<string, unknown>) => {
          calls.push({ method, ...(params ? { params } : {}) })
          return { thread: { id: method === 'thread/start' ? 'thr-new' : 'thr-old' } }
        }
      },
      { cwd: '/work', resumeThreadId: 'thr-old', ...launch },
      null
    )
    return { opened, calls }
  }

  // Codex takes developer instructions only when it starts a thread, and forgets them otherwise.
  it('starts it again with its instructions, though Codex could resume it', async () => {
    const { opened, calls } = await open({
      supersedeIfUnsaved: true,
      developerInstructions: 'Core rules'
    })
    expect(calls).toMatchObject([
      { method: 'thread/start', params: { developerInstructions: 'Core rules' } }
    ])
    expect(opened).toMatchObject({ threadId: 'thr-new', supersededThreadId: 'thr-old' })
  })

  it('resumes one that has turns, and a read-only run that is still loaded', async () => {
    for (const launch of [
      { developerInstructions: 'Core rules' },
      { developerInstructions: 'Core rules', supersedeIfUnsaved: true, ephemeral: true }
    ]) {
      expect((await open(launch)).calls.map(({ method }) => method)).toEqual(['thread/resume'])
    }
  })
})
