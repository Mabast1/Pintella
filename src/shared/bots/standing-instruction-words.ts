// How a standing instruction's parts read to its owner, before each client's own wording.
import { CONNECTOR_SOURCE_NAMES } from '../connectors/external-conversation-link'
import { runsAloneError } from './standing-instruction-alone'
import {
  EVENT_VALUE,
  type StandingPermission,
  type StandingStep,
  type StandingTarget,
  type StandingWatch
} from './standing-instruction'
import type { StandingLogEntry } from './standing-instruction-log-entry'
import { sliceAtCodeUnitLimit } from '../text/surrogate-safe-text-slice'

type StandingOperationOf<Target> = Target extends { via: 'google'; operation: infer Operation }
  ? Operation
  : Target extends { via: 'connector'; verb: infer Verb }
    ? Verb
    : never

const GOOGLE_APPS: Record<string, string> = {
  gmail: 'Gmail',
  calendar: 'Google Calendar',
  drive: 'Google Drive',
  docs: 'Google Docs',
  sheets: 'Google Sheets',
  contacts: 'Google Contacts'
}

const sentence = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

/** The app a read or step works in: "Gmail", "Notion", "api.example.com". */
export function standingAppName(target: StandingTarget): string {
  switch (target.via) {
    case 'google':
      return GOOGLE_APPS[target.operation.split('.')[0]] ?? 'Google'
    case 'connector':
      return CONNECTOR_SOURCE_NAMES[target.source]
    case 'mcp':
      return target.serverId
    case 'composio':
      return target.toolkit.split(/[_-]+/).map(sentence).join(' ')
    case 'http':
      return new URL(target.origin).host
  }
}

/** What the app itself does for a Google or connector target, whatever its label claims. */
export type StandingOperation = StandingOperationOf<StandingTarget>

export const standingOperation = (target: StandingTarget): StandingOperation | null =>
  target.via === 'google' ? target.operation : target.via === 'connector' ? target.verb : null

/** Which of another app's tools it is, as that app names it; null for an operation above. */
export function standingToolName(target: StandingTarget): string | null {
  switch (target.via) {
    case 'google':
    case 'connector':
      return null
    case 'mcp':
    case 'composio':
      return target.tool
    case 'http':
      return `${target.method} ${target.path}`
  }
}

/** "parent_id" as "Parent id". */
export function standingFieldName(field: string): string {
  const words = field
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replaceAll(/[_.-]+/g, ' ')
    .trim()
    .toLowerCase()
  return words ? sentence(words) : field
}

/** A field's value as text; null when it stands for whatever started the run. */
export function standingValueText(value: unknown): string | null {
  if (value === EVENT_VALUE) {
    return null
  }
  if (typeof value === 'string') {
    return value
  }
  return Array.isArray(value) && value.every((entry) => typeof entry !== 'object')
    ? value.join(', ')
    : JSON.stringify(value)
}

const SHORT_VALUES_CHARS = 160

/** What was filled in for one action, on one line, so two of the same step tell apart. */
export function standingFilledText(
  entry: Pick<StandingLogEntry, 'input' | 'stepId' | 'step'>,
  steps: readonly StandingStep[] = []
): string | null {
  const step = entry.step ?? steps.find(({ id }) => id === entry.stepId)
  const text = Object.entries(entry.input ?? {})
    .filter(([field]) => !step || step.open.includes(field))
    .map(([, value]) => standingValueText(value))
    .filter(Boolean)
    .join(' · ')
    .replace(/\s+/g, ' ')
  return text.length > SHORT_VALUES_CHARS
    ? `${sliceAtCodeUnitLimit(text, SHORT_VALUES_CHARS)}…`
    : text || null
}

/** A schedule that is only "every so many minutes or hours", which the preset sentences can't say. */
export function standingInterval(rule: string): { every: number; unit: 'minute' | 'hour' } | null {
  const text = rule.trim().replace(/^RRULE:/i, '')
  const cron = /^(?:\*\/(\d+) \*|\d+ \*\/(\d+)) \* \* \*$/.exec(text)
  if (cron) {
    const [unit, every, whole] =
      cron[1] === undefined
        ? (['hour', Number(cron[2]), 24] as const)
        : (['minute', Number(cron[1]), 60] as const)
    // Cron starts over each hour or day, so only an even step keeps its beat.
    return every > 0 && whole % every === 0 ? { every, unit } : null
  }
  const parts = new Map(text.split(';').map((part) => [part.split('=')[0], part.split('=')[1]]))
  const unit = { MINUTELY: 'minute', HOURLY: 'hour' }[parts.get('FREQ') ?? '']
  const every = Number(parts.get('INTERVAL'))
  const plain = [...parts.keys()].every((name) =>
    ['FREQ', 'INTERVAL', 'BYMINUTE', 'BYSECOND'].includes(name)
  )
  return (unit === 'minute' || unit === 'hour') && plain && every > 1 ? { every, unit } : null
}

export type StandingStepDraft = { permission: StandingPermission; people: string }

/** Addresses as typed, with commas, spaces or new lines between them. */
export const typedPeople = (text: string): string[] => [
  ...new Set(
    text
      .split(/[\s,;]+/)
      .map((entry) => entry.toLowerCase())
      .filter(Boolean)
  )
]

const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/

/** What stands between a step and running alone: names to add, a name that isn't an address, or
 *  that it always asks. Null when nothing does. */
export function aloneProblem(
  step: Pick<StandingStep, 'target' | 'pinned' | 'open'>,
  people: string
): 'names' | 'address' | 'always-asks' | null {
  const typed = typedPeople(people)
  if (typed.some((entry) => !EMAIL.test(entry))) {
    return 'address'
  }
  if (!runsAloneError({ ...step, people: typed })) {
    return null
  }
  return takesPeople(step) ? 'names' : 'always-asks'
}

/** Whether naming people matters to this step at all: it writes to them in Google. */
export const takesPeople = (
  step: Pick<StandingStep, 'target' | 'pinned' | 'open' | 'people'>
): boolean =>
  runsAloneError({ ...step, people: undefined }) !== null &&
  runsAloneError({ ...step, people: ['someone@example.com'] }) === null

/** The fields of a waiting action its owner may change first, as text. */
export function editableFields(entry: StandingLogEntry): [string, string][] {
  // A saved draft is edited in Gmail, where Send reads it from.
  return entry.draftRef
    ? []
    : (entry.step?.open ?? []).flatMap((field): [string, string][] => {
        const value = entry.input?.[field]
        return typeof value === 'string' ? [[field, value]] : []
      })
}

/** Everything that narrows a trigger, by name where its source gave one. */
export function standingTriggerFilters(
  trigger: Extract<StandingWatch, { kind: 'event' }>['triggers'][number]
): { only: string[]; except: string[] } {
  const rule: {
    account?: string
    calendar?: string
    in?: string[]
    project?: string[]
    from?: string[]
    to?: string[]
    exceptFrom?: string[]
    subject?: string
    subjectContains?: string
    textContains?: string
    label?: string
    run?: string
    names?: Record<string, string>
  } = trigger
  const named = (value: string): string => rule.names?.[value] ?? value
  const quoted = (text: string | undefined): string[] => (text ? [`“${text}”`] : [])
  return {
    only: [
      ...[rule.account, rule.calendar].flatMap((value) => value ?? []),
      ...[
        ...(rule.in ?? []),
        ...(rule.project ?? []),
        ...(rule.from ?? []),
        ...(rule.to ?? [])
      ].map(named),
      ...(rule.subject ? [named(rule.subject)] : []),
      ...quoted(rule.subjectContains),
      ...quoted(rule.textContains),
      ...[rule.label, rule.run].flatMap((value) => value ?? [])
    ],
    except: (rule.exceptFrom ?? []).map(named)
  }
}

/** An email rule with nothing to narrow it starts on every email that arrives. */
export const startsOnEveryEmail = (watch: StandingWatch): boolean =>
  watch.kind === 'event' &&
  watch.triggers.some(
    (trigger) =>
      trigger.source === 'gmail' &&
      !trigger.from?.length &&
      !trigger.to?.length &&
      !trigger.subjectContains &&
      !trigger.label
  )

/** The header an API key goes in, as "Authorization: Bearer"; null for a target without one. */
export const standingKeyHeader = (target: StandingTarget): string | null =>
  target.via === 'http' && target.auth
    ? `${target.auth.header}: ${target.auth.prefix}`.trim().replace(/:$/, '')
    : null

/** The values a card fixes, an API's fixed headers among them. */
export const standingFixed = (entry: {
  target: StandingTarget
  pinned: Record<string, unknown>
}): [string, unknown][] => [
  ...Object.entries(entry.pinned),
  ...(entry.target.via === 'http' ? Object.entries(entry.target.headers ?? {}) : [])
]

export type StandingStepChoice = { id: string; permission: StandingPermission; people?: string[] }

export const standingDraftOf = (step: StandingStep): StandingStepDraft => ({
  permission: step.permission,
  people: step.people?.join(', ') ?? ''
})

/** What the owner's drafts save as; null while a step still needs something. */
export function standingStepChoices(
  steps: readonly StandingStep[],
  drafts: Record<string, StandingStepDraft>
): StandingStepChoice[] | null {
  const ready = steps.every(
    (step) =>
      drafts[step.id].permission !== 'do' || aloneProblem(step, drafts[step.id].people) === null
  )
  return ready
    ? steps.map((step) => {
        const { permission, people } = drafts[step.id]
        return {
          id: step.id,
          permission,
          ...(takesPeople(step) && permission === 'do' ? { people: typedPeople(people) } : {})
        }
      })
    : null
}
