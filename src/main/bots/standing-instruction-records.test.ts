import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { BotChangeScope } from '../../shared/bots/core/bot-change-scope'
import type { StandingLogEntry } from '../../shared/bots/standing-instruction-log-entry'

let dir: string
vi.mock('../orca-profiles/profile-storage-paths', () => ({ getProfileUserDataPath: () => dir }))

const { runtimeStandingRecords } = await import('./standing-instruction-records')

beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'standing-records-'))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const line = (key: string, result: StandingLogEntry['result'], at: number): StandingLogEntry => ({
  at,
  instructionId: 'i1',
  revision: 1,
  runId: 'r1',
  key,
  label: 'Add a row',
  by: 'colleague',
  result
})

it('counts what waits for the owner by bot, and says so only when that changes', () => {
  const scopes: BotChangeScope[] = []
  const records = runtimeStandingRecords((scope) => scopes.push(scope))
  records.store.add({
    id: 'i1',
    botId: 'b1',
    name: 'File invoices',
    words: 'File invoices',
    watch: { kind: 'schedule', rrule: 'FREQ=HOURLY', dtstart: 0, timezone: 'UTC' },
    reads: [],
    steps: [
      {
        id: 'add',
        label: 'Add a row',
        target: { via: 'mcp', serverId: 'notion', tool: 'add', definitionHash: 'h' },
        pinned: {},
        open: [],
        permission: 'ask'
      }
    ],
    revision: 1,
    enabled: true,
    automationId: null,
    confirmedAt: 1,
    trialLeft: 0
  })
  const now = 4_000_000_000_000
  const changed = (work: () => void): boolean => {
    scopes.length = 0
    work()
    return scopes.some(({ kinds }) => kinds?.includes('items'))
  }
  expect(changed(() => records.log.append(line('a', 'waiting', now)))).toBe(true)
  expect(changed(() => records.log.append(line('b', 'waiting', now + 1)))).toBe(true)
  expect(records.waitingActions()).toEqual({ b1: { count: 2, at: now + 1 } })
  expect(changed(() => records.log.append(line('c', 'read', now + 2)))).toBe(false)
  expect(changed(() => records.log.append(line('b', 'skipped', now + 3)))).toBe(true)
  // What it told stays counted until its owner has seen it.
  const told = line('t', 'told', now + 4)
  expect(changed(() => records.log.append(told))).toBe(true)
  expect(records.waitingActions()).toEqual({ b1: { count: 2, news: 1, at: now + 4 } })
  expect(changed(() => records.log.append({ ...told, seen: true }))).toBe(true)
  expect(records.waitingActions()).toEqual({ b1: { count: 1, at: now } })
  expect(changed(() => records.store.remove('i1'))).toBe(true)
  expect(records.waitingActions()).toEqual({})
})
