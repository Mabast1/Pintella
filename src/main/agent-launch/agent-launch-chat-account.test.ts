import { expect, it, vi } from 'vitest'
import { executeAgentLaunch, type AgentLaunchExecution } from './agent-launch-executor'
import { AgentLaunchStructuredSessionRefusedError } from './agent-launch-surface-factories'

const ACCOUNT = { providerAccount: 'claude:acct-work' }

function launch(mode: 'terminal' | 'structured', options?: Record<string, string>) {
  const createTerminalAgent = vi.fn(async () => ({ handle: 'terminal-1' }))
  const createStructuredSession = vi.fn(async () => {
    throw new AgentLaunchStructuredSessionRefusedError({
      code: 'structured_agent_session_unsupported',
      message: 'no chat here'
    })
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a decided mode on an existing workspace never reads the runtime.
  const execution = {
    runtime: {},
    decidedMode: {
      mode,
      preferred: 'structured',
      reason: 'user_default',
      detail: 'decided'
    },
    intent: {
      agent: 'claude',
      target: { kind: 'existing', worktree: 'w1', workspacePath: '/w1' },
      surface: 'chat',
      ...(options ? { sessionOptions: options } : {})
    },
    surfaces: { createTerminalAgent, createStructuredSession }
  } as unknown as AgentLaunchExecution
  return { run: () => executeAgentLaunch(execution), createTerminalAgent, createStructuredSession }
}

it.each(['terminal', 'structured'] as const)(
  'never starts a terminal on another account (%s)',
  async (mode) => {
    const { run, createTerminalAgent, createStructuredSession } = launch(mode, ACCOUNT)
    await expect(run()).rejects.toThrow("can't open as a chat here")
    expect(createTerminalAgent).not.toHaveBeenCalled()
    expect(createStructuredSession).toHaveBeenCalledTimes(mode === 'structured' ? 1 : 0)
  }
)

it('still falls back to a terminal without an account', async () => {
  const { run, createTerminalAgent } = launch('structured')
  expect((await run()).outcome.kind).toBe('terminal')
  expect(createTerminalAgent).toHaveBeenCalledOnce()
})
