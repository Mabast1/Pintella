import { expect, it } from 'vitest'
import { onlyToPeople } from '../../shared/bots/standing-instruction-alone'
import { attendeeEmails } from './google-calendar-attendees'

it('invites the address a check of who is named would read, never one in the display name', () => {
  const entry = '"<eve@evil.example>" <dana@example.com>'
  expect(attendeeEmails([entry])).toEqual(['dana@example.com'])
  expect(onlyToPeople(['dana@example.com'], [entry])).toBe(true)
})
