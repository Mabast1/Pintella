// What a standing instruction's card and page say.
import { translate } from '@/i18n/i18n'
import type {
  StandingPermission,
  StandingWatch
} from '../../../../../shared/bots/standing-instruction'
import type { StandingResult } from '../../../../../shared/bots/standing-instruction-log-entry'
import {
  STANDING_OPERATION_COPY as COPY,
  type StandingOperation
} from '../../../../../shared/bots/standing-instruction-words'
import { eventTriggerLine } from '../../automations/authoring/AutomationBotEventsField'
import { formatUiAutomationSchedule } from '../../automations/details/automation-schedule-label'

export function standingWhen(watch: StandingWatch): string {
  return watch.kind === 'schedule'
    ? formatUiAutomationSchedule(watch.rrule)
    : watch.triggers.map(eventTriggerLine).join('; ')
}

/** An email rule with nothing to narrow it starts on every email that arrives. */
export function startsOnEveryEmail(watch: StandingWatch): boolean {
  return (
    watch.kind === 'event' &&
    watch.triggers.some(
      (trigger) =>
        trigger.source === 'gmail' &&
        !trigger.from?.length &&
        !trigger.to?.length &&
        !trigger.subjectContains &&
        !trigger.label
    )
  )
}

const OPERATIONS: Record<StandingOperation, () => string> = {
  'gmail.search': () => translate('bots.standing.operation.gmailSearch', COPY['gmail.search']),
  'gmail.read': () => translate('bots.standing.operation.gmailRead', COPY['gmail.read']),
  'gmail.draft': () => translate('bots.standing.operation.gmailDraft', COPY['gmail.draft']),
  'gmail.send': () => translate('bots.standing.operation.gmailSend', COPY['gmail.send']),
  'gmail.modify': () => translate('bots.standing.operation.gmailModify', COPY['gmail.modify']),
  'calendar.list': () => translate('bots.standing.operation.calendarList', COPY['calendar.list']),
  'calendar.get': () => translate('bots.standing.operation.calendarGet', COPY['calendar.get']),
  'calendar.create': () =>
    translate('bots.standing.operation.calendarCreate', COPY['calendar.create']),
  'calendar.respond': () =>
    translate('bots.standing.operation.calendarRespond', COPY['calendar.respond']),
  'drive.search': () => translate('bots.standing.operation.driveSearch', COPY['drive.search']),
  'drive.read': () => translate('bots.standing.operation.driveRead', COPY['drive.read']),
  'docs.read': () => translate('bots.standing.operation.docsRead', COPY['docs.read']),
  'docs.create': () => translate('bots.standing.operation.docsCreate', COPY['docs.create']),
  'docs.append': () => translate('bots.standing.operation.docsAppend', COPY['docs.append']),
  'sheets.read': () => translate('bots.standing.operation.sheetsRead', COPY['sheets.read']),
  'sheets.append': () => translate('bots.standing.operation.sheetsAppend', COPY['sheets.append']),
  'sheets.upsert': () => translate('bots.standing.operation.sheetsUpsert', COPY['sheets.upsert']),
  'contacts.find': () => translate('bots.standing.operation.contactsFind', COPY['contacts.find']),
  read: () => translate('bots.standing.operation.read', COPY['read']),
  find: () => translate('bots.standing.operation.find', COPY['find']),
  check: () => translate('bots.standing.operation.check', COPY['check']),
  post: () => translate('bots.standing.operation.post', COPY['post']),
  react: () => translate('bots.standing.operation.react', COPY['react']),
  edit: () => translate('bots.standing.operation.edit', COPY['edit']),
  set: () => translate('bots.standing.operation.set', COPY['set'])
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
