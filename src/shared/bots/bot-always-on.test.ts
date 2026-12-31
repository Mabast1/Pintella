import { describe, expect, it } from 'vitest'
import {
  ALWAYS_ON_DEFAULTS,
  BotAlwaysOnSchema,
  alwaysOnHours,
  alwaysOnWithinHours,
  effectiveLookAround,
  patchAlwaysOn
} from './bot-always-on'
import {
  botLookAround,
  LOOK_AROUND_DEFAULTS,
  lookAroundSchedule,
  patchLookAround
} from './look-around/bot-look-around'
import { BotSchema } from './core/bot-record-schemas'

const on = { ...ALWAYS_ON_DEFAULTS, on: true, since: 1000 }

describe('Look around setting', () => {
  it('is off until someone turns it on, and a saved choice stays', () => {
    expect(botLookAround({}).on).toBe(false)
    const { on: _on, ...rest } = LOOK_AROUND_DEFAULTS
    expect(botLookAround({ lookAround: { ...rest, on: true } }).on).toBe(true)
    // Turned on now: a slot from before is never caught up.
    expect(patchLookAround(botLookAround({}), { on: true }, 7)).toMatchObject({
      on: true,
      since: 7
    })
  })
})

describe('Always on setting', () => {
  it('leaves a bot without it exactly on its own Look around', () => {
    const own = { ...LOOK_AROUND_DEFAULTS, on: false, focus: 'reviews' }
    expect(effectiveLookAround({ agent: 'claude', lookAround: own })).toEqual(own)
    expect(effectiveLookAround({ agent: 'claude' })).toEqual(LOOK_AROUND_DEFAULTS)
    expect(
      effectiveLookAround({ agent: 'claude', lookAround: own, alwaysOn: { ...on, on: false } })
    ).toEqual(own)
  })

  it('never runs for an agent that cannot be held to reads', () => {
    const own = { ...LOOK_AROUND_DEFAULTS, on: false }
    expect(effectiveLookAround({ agent: 'gemini', lookAround: own, alwaysOn: on })).toEqual(own)
  })

  it('reviews on its own days and hours even where Look around is off', () => {
    const setting = effectiveLookAround({
      agent: 'codex',
      lookAround: { ...LOOK_AROUND_DEFAULTS, on: false },
      alwaysOn: { ...on, days: 'every-day', fromHour: 9, toHour: 15 }
    })
    expect(setting.on).toBe(true)
    expect(setting.since).toBe(1000)
    expect(lookAroundSchedule(setting)).toBe('0 9,11,13 * * *')
  })

  it('keeps the schedule of a plain look unchanged', () => {
    expect(lookAroundSchedule(LOOK_AROUND_DEFAULTS)).toBe('0 8,12,16,20 * * 1-5')
  })

  it('wraps an overnight window', () => {
    expect(alwaysOnHours({ fromHour: 22, toHour: 4 })).toEqual([0, 2, 22])
    const night = { days: 'every-day' as const, fromHour: 22, toHour: 4 }
    expect(alwaysOnWithinHours(night, new Date(2026, 11, 22, 23, 30).getTime())).toBe(true)
    expect(alwaysOnWithinHours(night, new Date(2026, 11, 22, 3, 0).getTime())).toBe(true)
    expect(alwaysOnWithinHours(night, new Date(2026, 11, 22, 12, 0).getTime())).toBe(false)
  })

  it('stays out of weekends on weekdays', () => {
    const saturdayNoon = new Date(2026, 11, 26, 12, 0).getTime()
    expect(alwaysOnWithinHours(ALWAYS_ON_DEFAULTS, saturdayNoon)).toBe(false)
    expect(alwaysOnWithinHours({ ...ALWAYS_ON_DEFAULTS, days: 'every-day' }, saturdayNoon)).toBe(
      true
    )
  })

  it('stamps when it was turned on and keeps unnamed fields', () => {
    expect(patchAlwaysOn({ ...ALWAYS_ON_DEFAULTS, fromHour: 7 }, { on: true }, 5)).toEqual({
      on: true,
      days: 'weekdays',
      fromHour: 7,
      toHour: 20,
      since: 5
    })
  })

  it('reads a value from a newer client without losing the setting or the bot', () => {
    expect(BotAlwaysOnSchema.parse({ on: true, days: 'lunar', fromHour: 99, toHour: 0 })).toEqual({
      on: true,
      days: 'weekdays',
      fromHour: 8,
      toHour: 20
    })
    expect(BotSchema.shape.alwaysOn.parse('nonsense')).toBeUndefined()
  })
})
