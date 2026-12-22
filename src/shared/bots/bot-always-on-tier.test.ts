import { describe, expect, it } from 'vitest'
import { QUICK_CHECK_LIMITS, quickCheck, quickCheckLaunch } from './bot-always-on-tier'

const small = { files: 2, lines: 40 }

describe('review tier', () => {
  it('gives a small change a quick check, unless the review was asked for or is the first', () => {
    expect(quickCheck('change', false, small)).toBe(true)
    expect(quickCheck('schedule', false, small)).toBe(true)
    expect(quickCheck('manual', false, small)).toBe(false)
    expect(quickCheck('full', false, small)).toBe(false)
    expect(quickCheck('change', true, small)).toBe(false)
  })

  it('gives a large change a full review', () => {
    const { files, lines } = QUICK_CHECK_LIMITS
    expect(quickCheck('change', false, { files, lines })).toBe(true)
    expect(quickCheck('change', false, { files: files + 1, lines: 0 })).toBe(false)
    expect(quickCheck('change', false, { files: 1, lines: lines + 1 })).toBe(false)
  })

  it('runs a quick check lighter: a smaller Claude model, less effort on Codex', () => {
    expect(quickCheckLaunch({ agent: 'claude', launch: { model: 'opus' } })?.model).toBe('haiku')
    const codex = quickCheckLaunch({ agent: 'codex', launch: { model: 'gpt-5.5' } })
    expect(codex).toEqual({ model: 'gpt-5.5', options: { effort: 'low' } })
    expect(quickCheckLaunch({ agent: 'gemini' })).toBeUndefined()
  })
})
