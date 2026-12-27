import { describe, expect, it, vi } from 'vitest'

vi.mock('../../bots/runs/bot-automation-sessions', () => ({
  botTurns: {},
  runtimeBotAutomationSessions: vi.fn()
}))
vi.mock('../../bots/automations/bot-background-run', () => ({ withLimit: vi.fn() }))
vi.mock('../../bots/chats/bot-chat-session', () => ({ requireStructuredHost: vi.fn() }))
vi.mock('../../bots/runs/bot-run-turn-watch', () => ({ watchBotTurnEnds: vi.fn() }))
vi.mock('../../startup/main-process-state', () => ({ mainProcessState: { core: {} } }))
vi.mock('./meetings-session', () => ({ localBot: vi.fn() }))
vi.mock('../../bots/workspaces/bot-home', () => ({
  botHomeFolder: vi.fn(),
  botsRootFolder: vi.fn()
}))
vi.mock('../../bots/tools/bot-tools-snapshot', () => ({
  readRawBotToolsSnapshot: vi.fn()
}))

const { lookupPrompt } = await import('./meetings-lookups')

const base = {
  id: 'l1',
  meetingId: 'm1',
  botId: 'b1',
  request: "Gather: Mabast's calendar for today and tomorrow.",
  speaker: 'Mabast',
  asOwner: true,
  title: 'Teams meeting',
  people: [],
  recent: ''
}

describe('call lookup prompts', () => {
  it('names the real calendar command in the call-start brief and forbids timeout', () => {
    const prompt = lookupPrompt({ ...base, purpose: 'brief' }, { name: 'Mark' })
    expect(prompt).toContain('`orca calendar list`')
    expect(prompt).not.toContain('google calendar')
    expect(prompt).toContain('do not wrap them in `timeout`')
  })

  it('forbids timeout in a question lookup too', () => {
    const prompt = lookupPrompt(base, { name: 'Mark' })
    expect(prompt).toContain('do not wrap them in `timeout`')
  })

  it('lets only the owner have things done during the call', () => {
    expect(lookupPrompt(base, { name: 'Mark' })).toContain('do exactly that now')
    const guest = lookupPrompt({ ...base, speaker: 'Sam', asOwner: false }, { name: 'Mark' })
    expect(guest).not.toContain('do exactly that now')
    expect(guest).toContain('Only read')
  })

  it('keeps the call-start brief read-only even for the owner', () => {
    const prompt = lookupPrompt({ ...base, purpose: 'brief' }, { name: 'Mark' })
    expect(prompt).toContain('Only read')
    expect(prompt).not.toContain('do exactly that now')
  })

  it("points question and brief lookups at the colleague's own tools", () => {
    const tools = [
      { name: 'atlassian', url: 'https://mcp.atlassian.com/v2/mcp' },
      {
        name: 'composio',
        url: 'https://backend.composio.dev/tool_router/x/mcp'
      }
    ]
    for (const prompt of [
      lookupPrompt(base, { name: 'Zoomie' }, tools),
      lookupPrompt({ ...base, purpose: 'brief' }, { name: 'Zoomie' }, tools)
    ]) {
      expect(prompt).toContain('atlassian (mcp.atlassian.com), composio (backend.composio.dev)')
      expect(prompt).toContain('Salesforce')
      expect(prompt).toContain('say nothing about your own tools')
    }
    expect(lookupPrompt(base, { name: 'Zoomie' })).not.toContain('your own MCP tools')
  })
})
