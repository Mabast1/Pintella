import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { assertLookAroundMayCall } from '../runtime/rpc/look-around-rpc-guard'
import { BotLookAroundStore } from './look-around/bot-look-around-store'
import { StandingInstructionSessions } from './standing-instruction-sessions'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'standing-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const sessions = () => new StandingInstructionSessions(() => join(dir, 'sessions.jsonl'))
const lookAround = (runs: StandingInstructionSessions) =>
  new BotLookAroundStore({ read: () => null, write: async () => {} }, () => {}, runs)

it('keeps a run without tools after a restart, when its chat holds words from strangers', () => {
  sessions().begin('run-1', 'b1')
  const store = lookAround(sessions())
  expect(store.botOfTidyUp('run-1')).toBe('b1')
  expect(store.botOfTidyUp('chat-1')).toBeNull()
})

it("refuses every command from a run, and none from the colleague's other chats", () => {
  const runs = sessions()
  runs.begin('run-1', 'b1')
  const runtime = { parts: { bots: { lookAround: lookAround(runs) } } }
  const call = (agentSessionId: string) => () =>
    assertLookAroundMayCall(
      runtime,
      { method: 'google.gmail.send', orchestrationCompatibilityEvidence: { agentSessionId } },
      undefined
    )
  expect(call('run-1')).toThrow()
  expect(call('chat-1')).not.toThrow()
})

it('leaves telling the owner to the app, so a run never notifies by itself', () => {
  const runs = sessions()
  runs.begin('run-1', 'b1')
  expect(lookAround(runs).lookTurnIsQuiet('run-1', 'failure')).toBe(true)
  expect(lookAround(runs).lookTurnIsQuiet('chat-1', 'failure')).toBe(false)
})
