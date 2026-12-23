// What a standing instruction's card and page say.
import { translate } from '@/i18n/i18n'
import type {
  StandingPermission,
  StandingWatch
} from '../../../../../shared/bots/standing-instruction'
import type { BotWaiting } from '../../../../../shared/bots/bot-waiting-actions'
import type { StandingResult } from '../../../../../shared/bots/standing-instruction-log-entry'
import {
  standingInterval,
  type StandingOperation
} from '../../../../../shared/bots/standing-instruction-words'
import { describeAutomationSchedule } from '../../../../../shared/automations/scheduling/automation-schedules'
import { eventTriggerLine } from '../../automations/authoring/AutomationBotEventsField'
import { formatUiAutomationSchedule } from '../../automations/details/automation-schedule-label'

/** What a bot holds for you, as one line: actions to answer, then news to see. */
export function standingHeldText({ count, news = 0 }: BotWaiting): string {
  const actions = count - news
  return [
    ...(actions > 0
      ? [
          translate('bots.standing.waiting.count', '{{count}} actions wait for your OK', {
            count: actions,
            defaultValue_one: '{{count}} action waits for your OK'
          })
        ]
      : []),
    ...(news > 0
      ? [
          translate('bots.standing.news.count', '{{count}} messages for you', {
            count: news,
            defaultValue_one: '{{count}} message for you'
          })
        ]
      : [])
  ].join(' · ')
}

function scheduleText(rule: string): string {
  const interval = standingInterval(rule)
  if (interval) {
    const { every: count, unit } = interval
    return unit === 'minute'
      ? translate('bots.standing.when.minutes', 'Every {{count}} minutes', {
          count,
          defaultValue_one: 'Every minute'
        })
      : translate('bots.standing.when.hours', 'Every {{count}} hours', {
          count,
          defaultValue_one: 'Every hour'
        })
  }
  const { kind } = describeAutomationSchedule(rule)
  const text = formatUiAutomationSchedule(rule)
  // Only the rule itself says when.
  return kind === 'custom' && text !== rule ? `${text} (${rule})` : text
}

export function standingWhen(watch: StandingWatch): string {
  return watch.kind === 'schedule'
    ? scheduleText(watch.rrule)
    : watch.triggers
        .map((trigger) =>
          [
            eventTriggerLine(trigger),
            ...('label' in trigger && trigger.source !== 'gmail' ? [trigger.label] : []),
            ...('account' in trigger ? [trigger.account] : [])
          ]
            .filter(Boolean)
            .join(' · ')
        )
        .join('; ')
}

const OPERATIONS: Record<StandingOperation, () => string> = {
  'gmail.search': () => translate('bots.standing.operation.gmailSearch', 'searches email'),
  'gmail.read': () => translate('bots.standing.operation.gmailRead', 'reads an email'),
  'gmail.draft': () => translate('bots.standing.operation.gmailDraft', 'saves a draft'),
  'gmail.send': () => translate('bots.standing.operation.gmailSend', 'sends an email'),
  'gmail.modify': () =>
    translate('bots.standing.operation.gmailModify', 'labels or archives email'),
  'calendar.list': () => translate('bots.standing.operation.calendarList', 'lists events'),
  'calendar.get': () => translate('bots.standing.operation.calendarGet', 'reads an event'),
  'calendar.create': () => translate('bots.standing.operation.calendarCreate', 'creates an event'),
  'calendar.respond': () =>
    translate('bots.standing.operation.calendarRespond', 'answers an invite'),
  'drive.search': () => translate('bots.standing.operation.driveSearch', 'searches files'),
  'drive.read': () => translate('bots.standing.operation.driveRead', 'reads a file'),
  'docs.read': () => translate('bots.standing.operation.docsRead', 'reads a document'),
  'docs.create': () => translate('bots.standing.operation.docsCreate', 'creates a document'),
  'docs.append': () => translate('bots.standing.operation.docsAppend', 'adds to a document'),
  'sheets.read': () => translate('bots.standing.operation.sheetsRead', 'reads a sheet'),
  'sheets.append': () => translate('bots.standing.operation.sheetsAppend', 'adds rows to a sheet'),
  'sheets.upsert': () =>
    translate('bots.standing.operation.sheetsUpsert', 'adds or updates rows in a sheet'),
  'contacts.find': () => translate('bots.standing.operation.contactsFind', 'finds a contact'),
  read: () => translate('bots.standing.operation.read', 'reads a thread'),
  find: () => translate('bots.standing.operation.find', 'searches'),
  check: () => translate('bots.standing.operation.check', 'checks an item'),
  post: () => translate('bots.standing.operation.post', 'posts a message'),
  react: () => translate('bots.standing.operation.react', 'adds a reaction'),
  edit: () => translate('bots.standing.operation.edit', 'edits its own message'),
  set: () => translate('bots.standing.operation.set', 'changes an item')
}

export const operationLabel = (operation: StandingOperation): string => OPERATIONS[operation]()

export function permissionLabel(permission: StandingPermission): string {
  switch (permission) {
    case 'do':
      return translate('bots.standing.permission.do', 'Do it without asking')
    case 'ask':
      return translate('bots.standing.permission.ask', 'Ask me each time')
    case 'tell':
      return translate('bots.standing.permission.tell', 'Only tell me')
  }
}

export function resultLabel(result: StandingResult): string {
  switch (result) {
    case 'done':
      return translate('bots.standing.result.done', 'Done')
    case 'told':
      return translate('bots.standing.result.told', 'Told you')
    case 'waiting':
      return translate('bots.standing.result.waiting', 'Waiting for you')
    case 'started':
      return translate('bots.standing.result.started', 'Doing it now')
    case 'failed':
      return translate('bots.standing.result.failed', 'Didn’t work')
    case 'unknown':
      return translate('bots.standing.result.unknown', 'May have worked. Check the app')
    case 'skipped':
      return translate('bots.standing.result.skipped', 'Skipped')
    case 'expired':
      return translate('bots.standing.result.expired', 'Dropped after waiting too long')
    case 'refused':
      return translate('bots.standing.result.refused', 'Stopped by the app')
    case 'read':
      return translate('bots.standing.result.read', 'Looked up')
    case 'ended':
      return translate('bots.standing.result.ended', 'Finished')
  }
}
