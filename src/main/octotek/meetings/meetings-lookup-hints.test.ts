import { describe, expect, it, vi } from 'vitest'

vi.mock('../../bots/bot-automation-sessions', () => ({
  botTurns: {},
  runtimeBotAutomationSessions: vi.fn()
}))
vi.mock('../../bots/bot-background-run', () => ({ withLimit: vi.fn() }))
vi.mock('../../bots/bot-chat-session', () => ({ requireStructuredHost: vi.fn() }))
vi.mock('../../bots/bot-run-turn-watch', () => ({ watchBotTurnEnds: vi.fn() }))
vi.mock('../../startup/main-process-state', () => ({ mainProcessState: { core: {} } }))
vi.mock('./meetings-session', () => ({ localBot: vi.fn() }))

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
})
