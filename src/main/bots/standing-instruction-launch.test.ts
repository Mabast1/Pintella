import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { makeTestBot } from './core/bot.test-fixture'
import type { StandingInstruction } from '../../shared/bots/standing-instruction'
import { parseAgentSessionOperationTimestamp } from '../../shared/agent-session/lifecycle/operations/agent-session-host-authority'
import type { AutomationBotLauncher } from '../automations/launch/automation-launch'
import { StandingInstructionActions } from './standing-instruction-actions'
import { StandingInstructionLauncher } from './standing-instruction-launch'
import { StandingInstructionLog } from './standing-instruction-log'
import { StandingInstructionSessions } from './standing-instruction-sessions'
import { StandingInstructionStore } from './standing-instruction-store'

const NOW = 1_800_000_000_000
const bot = makeTestBot({ id: 'bot-1', name: 'Mia', agent: 'claude' })
const instruction: StandingInstruction = {
  id: 'invoices',
  botId: 'bot-1',
  name: 'File invoices',
  words: 'File every invoice in Notion',
  watch: { kind: 'schedule', rrule: 'FREQ=HOURLY', dtstart: 0, timezone: 'UTC' },
  reads: [],
  steps: [
    {
      id: 'file',
      label: 'Add a row',
      target: { via: 'mcp', serverId: 'notion', tool: 'add', definitionHash: 'h' },
      pinned: {},
      open: ['title'],
      permission: 'do'
    }
  ],
  revision: 1,
  enabled: true,
  automationId: 'a-1',
  confirmedAt: 0,
  trialLeft: 0
}

function harness(reply: (sessionId: string) => Promise<string>) {
  const folder = mkdtempSync(join(tmpdir(), 'standing-launch-'))
  const now = () => NOW
  const store = new StandingInstructionStore(
    () => join(folder, 'store.json'),
    () => {}
  )
  store.add(instruction)
  const log = new StandingInstructionLog(() => join(folder, 'log.jsonl'), now)
  const records = {
    store,
    log,
    sessions: new StandingInstructionSessions(() => join(folder, 'sessions.txt'))
  }
  const perform = vi.fn(async () => ({ status: 'done' as const, summary: 'Added' }))
  const ended = vi.fn()
  const opened: (string | null)[] = []
  const launcher = new StandingInstructionLauncher({
    records,
    run: {
      store,
      log,
      actions: new StandingInstructionActions({
        store,
        log,
        now,
        perform,
        sendDraft: async () => ({ status: 'done', summary: '' })
      }),
      read: async () => '',
      now
    },
    sessions: {
      startConversation: async (of, { sessionId = '', run }) => {
        opened.push(records.sessions.botOf(sessionId) === of.id ? sessionId : null)
        return { sessionId, clientMessageId: run?.messageId ?? '', fingerprint: '' }
      },
      sendToSession: async (_bot, sessionId, _text, run) => {
        // As the chat host does, before it takes a message.
        if (parseAgentSessionOperationTimestamp(run?.messageId ?? '') === null) {
          throw new Error('agent_session_operation_invalid')
        }
        return { sessionId, clientMessageId: '', fingerprint: '' }
      },
      release: async () => {}
    },
    watchTurns: async () => {
      let ended = false
      return {
        next: async ({ sessionId }) => {
          // As the real one: a watch follows one turn.
          if (ended) {
            throw new Error('stopped watching')
          }
          ended = true
          return { outcome: 'success', message: await reply(sessionId) }
        },
        dispose: () => (ended = true)
      }
    },
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a run ignores how its turn stopped.
    stop: { stopTurn: async () => ({ outcome: 'accepted' }) as never, turnRunning: () => false },
    marked: () => {},
    power: { awakeNow: () => 0 },
    ended
  })
  let open = true
  const launch = (id: string) =>
    launcher.launch(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the launcher reads only these fields.
      {
        automation: { standingInstructionId: 'invoices' },
        run: { id, title: 'Run' },
        target: { bot, workspaceId: 'folder:1' },
        gate: { open: () => open, check: () => {} }
      } as unknown as Parameters<AutomationBotLauncher>[0]
    )
  const resume = (id: string) =>
    launcher.resume(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the launcher reads only these fields.
      {
        automation: { standingInstructionId: 'invoices' },
        run: { id, title: 'Run' },
        bot,
        signal: new AbortController().signal
      } as unknown as Parameters<StandingInstructionLauncher['resume']>[0]
    )
  return { launch, resume, store, log, perform, ended, opened, cancel: () => (open = false) }
}

const act = '{"act":[{"id":"file","input":{"title":"40"}}],"done":true}'

it('records the session as tool-free before it opens, and acts through the app', async () => {
  const { launch, perform, opened, ended } = harness(async () => act)
  const { completion, chatSessionId } = await launch('run-1')
  expect(await completion).toMatchObject({ status: 'completed' })
  expect(opened).toEqual([chatSessionId])
  expect(perform).toHaveBeenCalledOnce()
  expect(ended.mock.calls[0][2]).toMatchObject({ ok: true, counts: { done: 1 } })
})

it('runs one at a time for a colleague', async () => {
  let running = 0
  let most = 0
  const { launch } = harness(async () => {
    running += 1
    most = Math.max(most, running)
    await new Promise((resolve) => setImmediate(resolve))
    running -= 1
    return act
  })
  const launched = await Promise.all([launch('run-1'), launch('run-2'), launch('run-3')])
  await Promise.all(launched.map(({ completion }) => completion))
  expect(most).toBe(1)
})

it('does nothing more once the run is canceled', async () => {
  const { launch, perform, cancel } = harness(async () => {
    cancel()
    return act
  })
  const { completion } = await launch('run-1')
  expect(await completion).toMatchObject({ status: 'dispatch_failed' })
  expect(perform).not.toHaveBeenCalled()
})

it('starts nothing while instructions are paused or gone', async () => {
  const { launch, store, opened } = harness(async () => act)
  store.setPaused(true)
  await expect(launch('run-1')).rejects.toThrow('switched off')
  store.setPaused(false)
  store.remove('invoices')
  await expect(launch('run-2')).rejects.toThrow('removed')
  expect(opened).toEqual([])
})

it('runs a waiting run on the terms as they are when its turn comes', async () => {
  const { launch, store, perform } = harness(async () => {
    if (store.get('invoices')?.revision === 1) {
      store.update('invoices', 1, (entry) => ({ ...entry, words: 'File them' }))
    }
    return act
  })
  const [first, second] = [await launch('run-1'), await launch('run-2')]
  expect(await first.completion).toMatchObject({ status: 'dispatch_failed' })
  expect(await second.completion).toMatchObject({ status: 'completed' })
  expect(perform).toHaveBeenCalledOnce()
})

it('spends no turn on a waiting run whose instruction is switched off by then', async () => {
  const { launch, store, opened } = harness(async () => {
    store.setPaused(true)
    return act
  })
  const [first, second] = [await launch('run-1'), await launch('run-2')]
  await first.completion
  expect(await second.completion).toMatchObject({ status: 'dispatch_failed' })
  expect(opened).toHaveLength(1)
})

it('never starts a cut run over once it did something, and says to check it', async () => {
  const { resume, log, opened, ended } = harness(async () => act)
  log.append({
    at: NOW,
    instructionId: 'invoices',
    revision: 1,
    runId: 'run-1',
    key: 'k',
    stepId: 'file',
    label: 'Add a row',
    by: 'colleague',
    result: 'started'
  })
  expect(await resume('run-1')).toMatchObject({
    status: 'dispatch_failed',
    error: expect.stringContaining('Check')
  })
  expect(opened).toEqual([])
  expect(ended).toHaveBeenCalledOnce()
  expect(await resume('run-2')).toMatchObject({ status: 'completed' })
  // Its end is on record: only the app's own note of it was lost.
  expect(await resume('run-2')).toMatchObject({ status: 'completed' })
  expect(opened).toHaveLength(1)
})

it('keeps talking to its session for as many turns as a run takes', async () => {
  const replies = ['{"act":[{"id":"file","input":{"title":"40"}}]}', '{"done":true}']
  const { launch } = harness(async () => replies.shift() ?? '')
  expect(await (await launch('run-1')).completion).toMatchObject({ status: 'completed' })
})
