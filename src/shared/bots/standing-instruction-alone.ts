// When a confirmed step may run without asking: never while the run itself picks who gets it.
import { mailboxAddress, splitAddresses } from '../google/email-address-list'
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
  'guest',
  'guests',
  'collaborator',
  'collaborators',
  'registrant',
  'registrants',
  'subscriber',
  'subscribers',
  'webhook',
  'channel',
  'channels'
])
const EMAIL_WORDS = new Set(['email', 'emails'])
// Where an email address is most likely one more fact about a record, not someone to write to.
const RECORD_WORDS = new Set([
  'contact',
  'contacts',
  'lead',
  'leads',
  'customer',
  'customers',
  'company',
  'person',
  'record',
  'records',
  'row',
  'rows',
  'page',
  'pages',
  'database',
  'item',
  'items'
])
// Ordinary data in most tools (a contact's phone), but an address in one that reaches people.
const ADDRESS_WORDS = new Set([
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
  'call',
  'sharing',
  'access',
  'grant',
  'permission',
  'permissions',
  'collaborator',
  'collaborators',
  'member',
  'members',
  'registrant',
  'guest',
  'invitation',
  'subscribe',
  'publish'
])

export const wordsOf = (name: string): string[] =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)

/** The `{name}` parts of an API's path, filled in from fields of the same name. */
export const pathFields = (path: string): string[] =>
  [...path.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map(([, name]) => name)

const targetWords = (target: AloneStep['target']): string[] =>
  wordsOf('tool' in target ? target.tool : target.via === 'http' ? target.path : '')

function namesPeople(field: string, target: AloneStep['target']): boolean {
  const names = targetWords(target)
  const reaches = names.some((word) => MESSAGING_WORDS.has(word))
  const keepsRecords = !reaches && names.some((word) => RECORD_WORDS.has(word))
  return wordsOf(field).some(
    (word) =>
      PEOPLE_WORDS.has(word) ||
      (EMAIL_WORDS.has(word) && !keepsRecords) ||
      (reaches && ADDRESS_WORDS.has(word))
  )
}

/** The Google field that says where a step writes, when the run would fill it in. */
const GOOGLE_PLACES: Partial<Record<string, string>> = {
  'docs.create': 'folder',
  'docs.append': 'ref',
  'sheets.append': 'ref',
  'sheets.upsert': 'ref'
}

const has = (step: AloneStep, field: string) =>
  step.open.includes(field) || Object.hasOwn(step.pinned, field)

/** Why this step can't be "Do it without asking"; null when it can. */
export function runsAloneError(step: AloneStep): string | null {
  const { target } = step
  if (target.via === 'google') {
    const place = GOOGLE_PLACES[target.operation]
    if (place && step.open.includes(place)) {
      return 'To write there without asking, name the file or folder.'
    }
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
  if (target.via === 'http' && pathFields(target.path).some((field) => step.open.includes(field))) {
    return 'It picks the address each time, so it has to ask.'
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
  return addresses.every((text) => {
    const entries = splitAddresses(text)
    return (
      entries.length > 0 &&
      entries.every((entry) => {
        const address = mailboxAddress(entry)
        return address !== null && named.has(address) && !hasTwoAddresses(entry)
      })
    )
  })
}

/** Two <addresses> in one entry: mail services don't agree on which of them counts. */
const hasTwoAddresses = (entry: string): boolean =>
  entry.replaceAll(/"(?:\\.|[^"\\])*"/g, '').split('<').length > 2
