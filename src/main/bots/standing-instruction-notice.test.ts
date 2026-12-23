import { expect, it } from 'vitest'
import type { StandingLogEntry } from '../../shared/bots/standing-instruction-log-entry'
import { standingNotice, standingToldText } from './standing-instruction-notice'

const line = (patch: Partial<StandingLogEntry>): StandingLogEntry => ({
  at: 1,
  instructionId: 'i1',
  revision: 1,
  runId: 'r1',
  key: 'k',
  label: 'Told you',
  by: 'colleague',
  result: 'told',
  ...patch
})
const quiet = { done: 0, waiting: 0, told: 0, failed: 0 }
const about = { bot: 'Mia', name: 'Urgent email', told: null, newlyFailed: false }

it('keeps every line of a run for the owner, in order', () => {
  const lines = [
    line({ summary: 'The server is down.' }),
    line({ result: 'done' }),
    line({ stepId: 'refund', label: 'Refund it', summary: 'Refund it', input: { order: '1042' } })
  ]
  expect(standingToldText(lines)).toBe('The server is down.\n\nRefund it: 1042')
  expect(standingToldText([line({ result: 'done' })])).toBeNull()
})

it('never lets a waiting action hide what the run had to say', () => {
  const notice = standingNotice({
    ...about,
    counts: { ...quiet, waiting: 1, told: 1 },
    told: 'The server is down.'
  })
  expect(notice?.title).toBe('Mia needs your OK')
  expect(notice?.body).toContain('The server is down.')
})

it('says nothing about a run that had nothing for the owner', () => {
  expect(standingNotice({ ...about, counts: { ...quiet, done: 2 } })).toBeNull()
  expect(standingNotice({ ...about, counts: quiet, newlyFailed: true })).not.toBeNull()
})

it('cuts a long notice between words', () => {
  const told = 'word '.repeat(100).trim()
  const body = standingNotice({ ...about, counts: { ...quiet, told: 1 }, told })?.body ?? ''
  expect(body.length).toBeLessThanOrEqual(301)
  expect(body.endsWith('word…')).toBe(true)
})
