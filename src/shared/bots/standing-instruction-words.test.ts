import { expect, it } from 'vitest'
import { aloneProblem, editableFields, takesPeople } from './standing-instruction-words'

const SEND = {
  target: { via: 'google', operation: 'gmail.send' },
  pinned: {},
  open: ['to', 'body']
} as const

it('says what a step still needs before it may run alone', () => {
  const send = { ...SEND, open: [...SEND.open] }

  expect(aloneProblem(send, '')).toBe('names')
  expect(aloneProblem(send, 'dana')).toBe('address')
  expect(aloneProblem(send, 'Dana@example.com, li@example.com')).toBeNull()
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

it('still asks who, on a step that already names people', () => {
  expect(takesPeople({ ...SEND, open: [...SEND.open], people: ['dana@example.com'] })).toBe(true)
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
    step: { id: 's', label: 'Reply', ...SEND, open: [...SEND.open], permission: 'ask' }
  } as const

  expect(editableFields({ ...entry, input: { ...entry.input } })).toEqual([['body', 'Hello']])
  expect(editableFields({ ...entry, input: { ...entry.input }, draftRef: 'a b' })).toEqual([])
})
