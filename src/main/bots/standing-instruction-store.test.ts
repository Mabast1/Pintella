import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StandingInstruction } from '../../shared/bots/standing-instruction'
import { StandingInstructionLog } from './standing-instruction-log'
import { StandingInstructionStore } from './standing-instruction-store'

const DAY = 24 * 60 * 60 * 1000

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'standing-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

const instruction: StandingInstruction = {
  id: 'i1',
  botId: 'b1',
  name: 'File invoices',
  words: 'File invoices',
  watch: { kind: 'schedule', rrule: 'FREQ=HOURLY', dtstart: 0, timezone: 'UTC' },
  reads: [],
  steps: [
    {
      id: 's1',
      label: 'Archive it',
      target: { via: 'google', operation: 'gmail.modify' },
      pinned: { remove: ['inbox'] },
      open: ['refs'],
      permission: 'do'
    }
  ],
  revision: 1,
  enabled: true,
  automationId: null,
  confirmedAt: 1,
  trialLeft: 3
}

const file = () => join(dir, 'bot-standing-instructions.json')
const store = () => new StandingInstructionStore(file, () => {})

describe('StandingInstructionStore', () => {
  it('keeps an instruction across a restart', () => {
    store().add(instruction)
    expect(store().list('b1')).toEqual([instruction])
  })

  it('refuses a change made on an older revision, and raises it on each change', () => {
    const live = store()
    live.add(instruction)
    expect(live.update('i1', 1, (entry) => ({ ...entry, enabled: false }))?.revision).toBe(2)
    expect(live.update('i1', 1, (entry) => ({ ...entry, enabled: true }))).toBeNull()
    expect(live.get('i1')?.enabled).toBe(false)
  })

  it('refuses a change that breaks the rules, and keeps what it had', () => {
    const live = store()
    live.add(instruction)
    expect(() => live.update('i1', 1, (entry) => ({ ...entry, steps: [] }))).toThrow()
    expect(live.get('i1')).toEqual(instruction)
  })

  it('counts a trial action down without ending the runs of the same terms', () => {
    const live = store()
    live.add(instruction)
    live.trialActionDone('i1', 1)
    expect(live.get('i1')).toMatchObject({ revision: 1, trialLeft: 2 })
  })

  it('gives nothing and never overwrites a file it cannot read', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    writeFileSync(file(), '{"instructions": [{"id": "from-a-newer-app"}]}')
    const live = store()
    expect(live.list('b1')).toEqual([])
    expect(() => live.add(instruction)).toThrow()
    expect(readFileSync(file(), 'utf8')).toContain('from-a-newer-app')
  })
})

describe('StandingInstructionLog', () => {
  const path = () => join(dir, 'log.jsonl')
  const entry = (at: number, result: 'started' | 'done' = 'done') => ({
    at,
    instructionId: 'i1',
    revision: 1,
    runId: 'r1',
    key: `event:s1:${at}`,
    stepId: 's1',
    label: 'Archive it',
    by: 'colleague' as const,
    result
  })

  it('knows after a restart which actions were cut off, and that they may have worked', () => {
    const log = new StandingInstructionLog(path, () => 100 * DAY)
    log.append(entry(100 * DAY, 'started'))
    const again = new StandingInstructionLog(path, () => 100 * DAY)
    expect(again.last(`event:s1:${100 * DAY}`)?.result).toBe('unknown')
    expect(again.last('event:s1:other')).toBeNull()
  })

  it('counts each action once against the day', () => {
    const log = new StandingInstructionLog(path, () => 100 * DAY)
    log.append(entry(100 * DAY, 'started'))
    log.append(entry(100 * DAY))
    log.append(entry(98 * DAY))
    expect(log.actionsSince('i1', 99 * DAY)).toBe(1)
  })

  it('skips a line cut short by a crash, and keeps what follows whole', () => {
    const log = new StandingInstructionLog(path, () => 100 * DAY)
    log.append(entry(99 * DAY))
    appendFileSync(path(), '{"at": 1, "instr')
    const again = new StandingInstructionLog(path, () => 100 * DAY)
    again.append(entry(100 * DAY))
    expect(
      new StandingInstructionLog(path, () => 100 * DAY).read('i1', 10).map((line) => line.at)
    ).toEqual([100 * DAY, 99 * DAY])
  })

  it('drops entries older than 90 days', () => {
    const log = new StandingInstructionLog(path, () => 100 * DAY)
    log.append(entry(5 * DAY))
    log.append(entry(99 * DAY))
    const again = new StandingInstructionLog(path, () => 100 * DAY)
    expect(again.read('i1', 10)).toHaveLength(1)
    expect(readFileSync(path(), 'utf8').trim().split('\n')).toHaveLength(1)
  })
})
