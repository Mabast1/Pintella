// The phone's words for a standing instruction, matching the computer's.
import type {
  StandingPermission,
  StandingWatch
} from '../../../../src/shared/bots/standing-instruction'
import {
  standingInterval,
  type StandingOperation,
  standingTriggerFilters
} from '../../../../src/shared/bots/standing-instruction-words'
import { describeAutomationSchedule } from '../../../../src/shared/automations/scheduling/automation-schedules'
import { formatAutomationScheduleDescriptor } from '../../automations/automation-schedule-label'
import type { Translate } from '../../i18n/mobile-i18n'
import { eventLabel } from '../core/mobile-bot-sheet-copy'

const OPERATIONS: Record<StandingOperation, (t: Translate) => string> = {
  'gmail.search': (t) => t('bots.standing.operation.gmailSearch', 'searches email'),
  'gmail.read': (t) => t('bots.standing.operation.gmailRead', 'reads an email'),
  'gmail.draft': (t) => t('bots.standing.operation.gmailDraft', 'saves a draft'),
  'gmail.send': (t) => t('bots.standing.operation.gmailSend', 'sends an email'),
  'gmail.modify': (t) => t('bots.standing.operation.gmailModify', 'labels or archives email'),
  'calendar.list': (t) => t('bots.standing.operation.calendarList', 'lists events'),
  'calendar.get': (t) => t('bots.standing.operation.calendarGet', 'reads an event'),
  'calendar.create': (t) => t('bots.standing.operation.calendarCreate', 'creates an event'),
  'calendar.respond': (t) => t('bots.standing.operation.calendarRespond', 'answers an invite'),
  'drive.search': (t) => t('bots.standing.operation.driveSearch', 'searches files'),
  'drive.read': (t) => t('bots.standing.operation.driveRead', 'reads a file'),
  'docs.read': (t) => t('bots.standing.operation.docsRead', 'reads a document'),
  'docs.create': (t) => t('bots.standing.operation.docsCreate', 'creates a document'),
  'docs.append': (t) => t('bots.standing.operation.docsAppend', 'adds to a document'),
  'sheets.read': (t) => t('bots.standing.operation.sheetsRead', 'reads a sheet'),
  'sheets.append': (t) => t('bots.standing.operation.sheetsAppend', 'adds rows to a sheet'),
  'sheets.upsert': (t) =>
    t('bots.standing.operation.sheetsUpsert', 'adds or updates rows in a sheet'),
  'contacts.find': (t) => t('bots.standing.operation.contactsFind', 'finds a contact'),
  read: (t) => t('bots.standing.operation.read', 'reads a thread'),
  find: (t) => t('bots.standing.operation.find', 'searches'),
  check: (t) => t('bots.standing.operation.check', 'checks an item'),
  post: (t) => t('bots.standing.operation.post', 'posts a message'),
  react: (t) => t('bots.standing.operation.react', 'adds a reaction'),
  edit: (t) => t('bots.standing.operation.edit', 'edits its own message'),
  set: (t) => t('bots.standing.operation.set', 'changes an item')
}

export const operationLabel = (operation: StandingOperation, t: Translate): string =>
  OPERATIONS[operation](t)

export function permissionLabel(permission: StandingPermission, t: Translate): string {
  switch (permission) {
    case 'do':
      return t('bots.standing.permission.do', 'Do it without asking')
    case 'ask':
      return t('bots.standing.permission.ask', 'Ask me each time')
    case 'tell':
      return t('bots.standing.permission.tell', 'Only tell me')
  }
}

type Trigger = Extract<StandingWatch, { kind: 'event' }>['triggers'][number]

function triggerText(trigger: Trigger, t: Translate): string {
  const { only, except } = standingTriggerFilters(trigger)
  return [
    trigger.source === 'gmail'
      ? t('bots.standing.phone.newEmail', 'On a new email')
      : trigger.source === 'calendar'
        ? t('bots.standing.phone.beforeEvent', '{{count}} min before a calendar event', {
            count: trigger.minutesBefore
          })
        : eventLabel(trigger, t),
    ...(only.length > 0
      ? [t('bots.standing.phone.only', 'only {{filters}}', { filters: only.join(', ') })]
      : []),
    ...('fromOwner' in trigger && trigger.fromOwner
      ? [t('bots.standing.phone.yours', 'your own too')]
      : []),
    ...('onOwnerMessage' in trigger && trigger.onOwnerMessage
      ? [t('bots.standing.phone.onYours', 'on your messages')]
      : []),
    ...(except.length > 0
      ? [t('bots.standing.phone.except', 'except {{people}}', { people: except.join(', ') })]
      : [])
  ].join(' · ')
}

function scheduleText(rule: string, t: Translate, locale: string): string {
  const interval = standingInterval(rule)
  if (interval) {
    const { every: count, unit } = interval
    return unit === 'minute'
      ? t('bots.standing.when.minutes', 'Every {{count}} minutes', {
          count,
          defaultValue_one: 'Every minute'
        })
      : t('bots.standing.when.hours', 'Every {{count}} hours', {
          count,
          defaultValue_one: 'Every hour'
        })
  }
  const schedule = describeAutomationSchedule(rule)
  const text = formatAutomationScheduleDescriptor(schedule, t, locale)
  // Only the rule itself says when.
  return schedule.kind === 'custom' && text !== rule ? `${text} (${rule})` : text
}

export function standingWhen(watch: StandingWatch, t: Translate, locale: string): string {
  return watch.kind === 'schedule'
    ? scheduleText(watch.rrule, t, locale)
    : watch.triggers.map((trigger) => triggerText(trigger, t)).join('; ')
}
