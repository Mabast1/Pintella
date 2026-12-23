import { expect, it } from 'vitest'
import {
  aloneProblem,
  editableFields,
  standingInterval,
  takesPeople
} from './standing-instruction-words'

const SEND = {
  target: { via: 'google' as const, operation: 'gmail.send' as const },
  pinned: {},
  open: ['to', 'body']
}

it('says what a step still needs before it may run alone', () => {
  expect(aloneProblem(SEND, '')).toBe('names')
  expect(aloneProblem(SEND, 'dana')).toBe('address')
  expect(aloneProblem(SEND, 'Dana@example.com, li@example.com')).toBeNull()
  expect(
    aloneProblem(
      {
        target: { via: 'composio', toolkit: 'outlook', tool: 'OUTLOOK_SEND', definitionHash: 'x' },
        pinned: {},
        open: ['to']
      },
      ''
    )
  ).toBe('always-asks')
})

it('offers no names for a file the run picks, since names would not settle it', () => {
  const append = {
    target: { via: 'google' as const, operation: 'docs.append' as const },
    pinned: {},
    open: ['ref', 'text']
  }
  expect(aloneProblem(append, '')).toBe('always-asks')
  expect(takesPeople(append)).toBe(false)
})

it('still asks who, on a step that already names people', () => {
  expect(takesPeople({ ...SEND, people: ['dana@example.com'] })).toBe(true)
})

it('never offers a saved draft for editing, since Send reads it from Gmail', () => {
  const entry = {
    at: 0,
    instructionId: 'i',
    revision: 1,
    runId: 'r',
    key: 'k',
    label: 'Reply',
    by: 'colleague',
    result: 'waiting',
    input: { body: 'Hello', to: ['dana@example.com'] },
    step: { id: 's', label: 'Reply', ...SEND, permission: 'ask' }
  } as const

  expect(editableFields({ ...entry, input: { ...entry.input } })).toEqual([['body', 'Hello']])
  expect(editableFields({ ...entry, input: { ...entry.input }, draftRef: 'a b' })).toEqual([])
})

it.each([
  ['*/15 * * * *', { every: 15, unit: 'minute' }],
  ['0 */2 * * *', { every: 2, unit: 'hour' }],
  ['FREQ=MINUTELY;INTERVAL=30', { every: 30, unit: 'minute' }],
  ['RRULE:FREQ=HOURLY;INTERVAL=4;BYMINUTE=0', { every: 4, unit: 'hour' }],
  // Not even steps, or only on some days.
  ['*/7 * * * *', null],
  ['*/15 * * * 1-5', null],
  ['FREQ=HOURLY;INTERVAL=4;BYDAY=MO', null],
  ['0 9 * * *', null]
])('reads %s as a plain interval or none', (rule, interval) => {
  expect(standingInterval(rule)).toEqual(interval)
})
