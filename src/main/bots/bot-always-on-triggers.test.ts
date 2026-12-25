import { describe, expect, it } from 'vitest'
import { ALWAYS_ON_DEFAULTS } from '../../shared/bots/bot-always-on'
import {
  BotAlwaysOnTriggers,
  CHANGE_CHECK_EVERY_MS,
  CHANGE_QUIET_MS,
  CHANGE_RETRY_GAP_MS,
  CHANGE_REVIEW_GAP_MS,
  type TriggerBot
} from './bot-always-on-triggers'
import { EMPTY_BOT_LOOK, type BotLookState } from './look-around/bot-look-around-state'

// A Tuesday at 10 AM, inside the default hours.
const NOW = new Date(2026, 11, 22, 10, 0).getTime()
const bot: TriggerBot = {
  id: 'b1',
  projectId: 'p1',
  alwaysOn: { ...ALWAYS_ON_DEFAULTS, on: true }
}
const reviewed: BotLookState = { ...EMPTY_BOT_LOOK, alwaysOn: { fingerprint: 'A' } }

describe('change-started reviews', () => {
  it('waits for the project to go quiet after a change', async () => {
    let current = 'A'
    const triggers = new BotAlwaysOnTriggers(async () => current)
    expect(await triggers.due(bot, reviewed, NOW)).toBe(false)
    current = 'B'
    const seen = NOW + CHANGE_CHECK_EVERY_MS
    expect(await triggers.due(bot, reviewed, seen)).toBe(false)
    // Still being edited: the quiet period starts over.
    current = 'C'
    expect(await triggers.due(bot, reviewed, seen + CHANGE_QUIET_MS)).toBe(false)
    expect(await triggers.due(bot, reviewed, seen + 2 * CHANGE_QUIET_MS)).toBe(true)
  })

  it('never starts before a first review, outside hours, or when off', async () => {
    const triggers = new BotAlwaysOnTriggers(async () => 'B')
    const later = NOW + CHANGE_CHECK_EVERY_MS + CHANGE_QUIET_MS
    expect(await triggers.due(bot, EMPTY_BOT_LOOK, NOW)).toBe(false)
    expect(await triggers.due(bot, EMPTY_BOT_LOOK, later)).toBe(false)
    const night = new Date(2026, 11, 22, 23, 0).getTime()
    expect(await triggers.due(bot, reviewed, night)).toBe(false)
    expect(await triggers.due(bot, reviewed, night + CHANGE_QUIET_MS)).toBe(false)
    const off: TriggerBot = { ...bot, alwaysOn: ALWAYS_ON_DEFAULTS }
    expect(await triggers.due(off, reviewed, NOW)).toBe(false)
    expect(await triggers.due(off, reviewed, later)).toBe(false)
  })

  it('holds back right after a review', async () => {
    const triggers = new BotAlwaysOnTriggers(async () => 'B')
    const state = { ...reviewed, runs: [{ sessionId: 's', startedAt: NOW - 60_000, endedAt: NOW }] }
    expect(await triggers.due(bot, state, NOW)).toBe(false)
    expect(await triggers.due(bot, state, NOW + CHANGE_QUIET_MS)).toBe(false)
  })

  it('waits longer after a failed review and through a usage limit', async () => {
    const triggers = new BotAlwaysOnTriggers(async () => 'B')
    const failed: BotLookState = {
      ...reviewed,
      runs: [{ sessionId: 'r1', startedAt: NOW, endedAt: NOW + 1, error: 'failed' }]
    }
    const afterGap = NOW + CHANGE_REVIEW_GAP_MS + 1
    expect(await triggers.due(bot, failed, afterGap)).toBe(false)
    expect(await triggers.due(bot, failed, afterGap + CHANGE_QUIET_MS)).toBe(false)
    const limited: BotLookState = {
      ...reviewed,
      runs: [
        {
          sessionId: 'r1',
          startedAt: NOW - CHANGE_RETRY_GAP_MS,
          endedAt: NOW - CHANGE_RETRY_GAP_MS + 1,
          usageLimited: { resetsAt: NOW + 60 * 60 * 1000 }
        }
      ]
    }
    expect(await triggers.due(bot, limited, NOW + 1)).toBe(false)
    expect(await triggers.due(bot, limited, NOW + 1 + CHANGE_QUIET_MS)).toBe(false)
  })
})
