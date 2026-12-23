import { describe, expect, it } from 'vitest'
import type { StandingInstruction } from '../../shared/bots/standing-instruction'
import { instructionDraft } from './bot-instruction-draft'

const SCHEDULE = {
  kind: 'schedule',
  rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
  dtstart: 0,
  timezone: 'America/New_York'
} as const

const INSTRUCTION: StandingInstruction = {
  id: 'one',
  botId: 'bot',
  name: 'File invoices',
  words: 'When an invoice arrives, log it.',
  watch: SCHEDULE,
  reads: [],
  steps: [
    {
      id: 'log',
      label: 'Add a row',
      target: {
        via: 'http',
        origin: 'https://api.example.com',
        path: '/rows',
        method: 'POST',
        auth: { secretRef: 'saved', header: 'Authorization', prefix: 'Bearer ' }
      },
      pinned: { sheet: 'Invoices' },
      open: ['amount'],
      permission: 'do'
    }
  ],
  revision: 1,
  enabled: true,
  automationId: null,
  confirmedAt: 0,
  trialLeft: 0
}

describe('instructionDraft', () => {
  it('keeps what a change leaves out, without the app’s own reference to the key', () => {
    const draft = instructionDraft('{"name":"Log invoices"}', undefined, INSTRUCTION)

    expect(draft).toMatchObject({
      name: 'Log invoices',
      words: INSTRUCTION.words,
      watch: SCHEDULE,
      steps: [{ id: 'log', set: { sheet: 'Invoices' }, open: ['amount'], permission: 'do' }]
    })
    expect(JSON.stringify(draft)).not.toContain('secretRef')
  })

  it('refuses a new instruction that says nothing about what starts it', () => {
    expect(() => instructionDraft('{}', undefined, undefined)).toThrow(/what starts it/)
  })

  it('names a misspelled part instead of dropping it', () => {
    const file = {
      name: 'A',
      words: 'B',
      steps: [
        { id: 's', label: 'S', target: { via: 'google', operation: 'gmail.draft' }, pinned: {} }
      ]
    }

    expect(() => instructionDraft(JSON.stringify(file), SCHEDULE, undefined)).toThrow(
      /steps\.0: .*pinned/
    )
  })
})
