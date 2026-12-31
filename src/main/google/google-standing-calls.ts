// What a standing instruction reads and does in Google. Loaded on first use, so the bot modules
// never hold Google's.
import * as z from 'zod'
import {
  CalendarGetParams,
  CalendarListParams,
  ContactsFindParams,
  GmailReadParams,
  GmailSearchParams
} from '../../shared/rpc-contract/google-read-params'
import {
  CalendarCreateParams,
  CalendarRespondParams,
  GmailDraftParams,
  GmailModifyParams
} from '../../shared/rpc-contract/google-write-params'
import {
  DocsAppendParams,
  DocsCreateParams,
  DocsReadParams,
  DriveReadParams,
  DriveSearchParams,
  SheetsAppendParams,
  SheetsReadParams,
  SheetsUpsertParams
} from '../../shared/rpc-contract/google-files-params'
import type { StandingRead, StandingStep } from '../../shared/bots/standing-instruction'
import { type GoogleApi, GoogleToolError } from './google-api-client'
import { getCalendarEvent, listCalendarEvents } from './calendar/google-calendar-read'
import { createCalendarEvent, respondToCalendarEvent } from './calendar/google-calendar-write'
import { findContacts } from './google-contacts-read'
import { appendDoc, createDoc, readDoc } from './docs/google-docs'
import { searchDrive } from './google-drive'
import { readDrive } from './google-drive-read'
import { readGmail, searchGmail } from './google-gmail-read'
import { modifyGmail } from './google-gmail-write'
import { appendSheet, readSheet, upsertSheet } from './sheets/google-sheets'

export { googleApi, GoogleToolError } from './google-api-client'
export { listGoogleAccounts, readGoogleDefaultAccount } from './google-credential-store'
export { searchGmail } from './google-gmail-read'
export { saveGmailDraft, sendGmailDraft } from './google-gmail-write'
export { googleRuleTargets, isGmailTarget } from './google-trigger-match'
export { GmailDraftParams } from '../../shared/rpc-contract/google-write-params'

type GoogleRead = Extract<StandingRead['target'], { via: 'google' }>['operation']
type GoogleStep = Extract<StandingStep['target'], { via: 'google' }>['operation']
type Operation = {
  schema: z.ZodType
  run: (api: GoogleApi, input: Record<string, unknown>) => Promise<unknown>
}

function operation<Schema extends z.ZodType>(
  schema: Schema,
  run: (api: GoogleApi, params: z.output<Schema>) => Promise<unknown>
): Operation {
  return {
    schema,
    run: async (api, input) => {
      const parsed = schema.safeParse(input)
      if (!parsed.success) {
        const [issue] = parsed.error.issues
        throw new GoogleToolError(`${issue?.path.join('.') || 'Input'}: ${issue?.message}`)
      }
      return run(api, parsed.data)
    }
  }
}

const now = () => Date.now()

export const STANDING_READS: Record<GoogleRead, Operation> = {
  'gmail.search': operation(GmailSearchParams, searchGmail),
  'gmail.read': operation(GmailReadParams, readGmail),
  'calendar.list': operation(CalendarListParams, (api, params) =>
    listCalendarEvents(api, { ...params, now: now() })
  ),
  'calendar.get': operation(CalendarGetParams, (api, params) =>
    getCalendarEvent(api, { ...params, now: now() })
  ),
  'drive.search': operation(DriveSearchParams, searchDrive),
  'drive.read': operation(DriveReadParams, readDrive),
  'docs.read': operation(DocsReadParams, readDoc),
  'sheets.read': operation(SheetsReadParams, readSheet),
  'contacts.find': operation(ContactsFindParams, (api, { query }) => findContacts(api, query))
}

export const STANDING_STEPS: Record<
  Exclude<GoogleStep, 'gmail.draft' | 'gmail.send'>,
  Operation
> = {
  'gmail.modify': operation(GmailModifyParams, modifyGmail),
  'calendar.create': operation(CalendarCreateParams, (api, params) =>
    createCalendarEvent(api, { ...params, now: now() })
  ),
  'calendar.respond': operation(CalendarRespondParams, (api, params) =>
    respondToCalendarEvent(api, { ...params, now: now() })
  ),
  'docs.create': operation(DocsCreateParams, (api, params) =>
    createDoc(api, { ...params, askedBy: null })
  ),
  'docs.append': operation(DocsAppendParams, appendDoc),
  'sheets.append': operation(SheetsAppendParams, appendSheet),
  'sheets.upsert': operation(SheetsUpsertParams, upsertSheet)
}

/** What an operation takes, as JSON Schema; null for one there isn't. */
export function standingInputSchema(name: string): unknown {
  const schemas: Record<string, Pick<Operation, 'schema'>> = {
    ...STANDING_READS,
    ...STANDING_STEPS,
    'gmail.draft': { schema: GmailDraftParams },
    'gmail.send': { schema: GmailDraftParams }
  }
  return Object.hasOwn(schemas, name)
    ? z.toJSONSchema(schemas[name].schema, { io: 'input', unrepresentable: 'any' })
    : null
}
