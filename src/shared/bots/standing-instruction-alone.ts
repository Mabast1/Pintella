// When a confirmed step may run without asking: never while the run itself picks who gets it.
import type { StandingStep } from './standing-instruction'

type AloneStep = Pick<StandingStep, 'target' | 'pinned' | 'open' | 'people'>

const PEOPLE_WORDS = new Set([
  'to',
  'cc',
  'bcc',
  'recipient',
  'recipients',
  'receiver',
  'receivers',
  'attendee',
  'attendees',
  'invitee',
  'invitees',
  'channel',
  'channels'
])
// Ordinary data in most tools (a contact's email), but an address in one that messages people.
const ADDRESS_WORDS = new Set([
  'email',
  'emails',
  'address',
  'addresses',
  'phone',
  'number',
  'user',
  'users',
  'member',
  'members',
  'participants',
  'chat',
  'conversation',
  'room',
  'handle'
])
const MESSAGING_WORDS = new Set([
  'send',
  'message',
  'messages',
  'mail',
  'email',
  'reply',
  'forward',
  'invite',
  'share',
  'sms',
  'text',
  'dm',
  'notify',
  'call'
])

const wordsOf = (name: string): string[] =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)

function messages(target: AloneStep['target']): boolean {
  const name = 'tool' in target ? target.tool : target.via === 'http' ? target.path : ''
  return wordsOf(name).some((word) => MESSAGING_WORDS.has(word))
}

function namesPeople(field: string, target: AloneStep['target']): boolean {
  const messaging = messages(target)
  return wordsOf(field).some(
    (word) => PEOPLE_WORDS.has(word) || (messaging && ADDRESS_WORDS.has(word))
  )
}

const has = (step: AloneStep, field: string) =>
  step.open.includes(field) || Object.hasOwn(step.pinned, field)

/** Why this step can't be "Do it without asking"; null when it can. */
export function runsAloneError(step: AloneStep): string | null {
  const { target } = step
  if (target.via === 'google') {
    const writesToPeople =
      target.operation === 'gmail.send' ||
      (target.operation === 'calendar.create' && has(step, 'with'))
    return writesToPeople && !step.people?.length
      ? 'To send without asking, name the people it may write to.'
      : null
  }
  if (target.via === 'connector') {
    return Object.hasOwn(step.pinned, 'ref')
      ? null
      : 'To post without asking, name the place it posts to.'
  }
  return step.open.some((field) => namesPeople(field, target))
    ? 'It picks who gets this each time, so it has to ask.'
    : null
}

function peopleFieldWithin(value: unknown, target: AloneStep['target']): boolean {
  if (Array.isArray(value)) {
    return value.some((entry) => peopleFieldWithin(entry, target))
  }
  if (typeof value !== 'object' || value === null) {
    return false
  }
  return Object.entries(value).some(
    ([field, entry]) => namesPeople(field, target) || peopleFieldWithin(entry, target)
  )
}

/** Why this input needs the owner even on a step that runs alone: it names someone the card
 *  doesn't. A sent email is checked by its saved draft instead, which holds who it really goes to. */
export function ownerCheckReason(step: AloneStep, input: Record<string, unknown>): string | null {
  const { target } = step
  if (target.via !== 'google') {
    return peopleFieldWithin(Object.values(input), target) ? 'It names who gets this.' : null
  }
  return target.operation === 'calendar.create' &&
    !onlyToPeople(step.people, stringsOf({ ...input, ...step.pinned }.with))
    ? "It invites someone the card doesn't name."
    : null
}

const stringsOf = (value: unknown): string[] =>
  value === undefined ? [] : (Array.isArray(value) ? value : [value]).map(String)

/** Whether every address is one the card names; "Dana <dana@example.com>" counts by its address. */
export function onlyToPeople(
  people: readonly string[] | undefined,
  addresses: readonly string[]
): boolean {
  const named = new Set(people)
  return addresses.every((entry) => {
    const bracketed = /<([^<>]*)>\s*$/.exec(entry)?.[1]
    return named.has((bracketed ?? entry).trim().toLowerCase())
  })
}
