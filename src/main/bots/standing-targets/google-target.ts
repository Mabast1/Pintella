// A standing instruction's Google reads and steps, as the colleague's own Google access allows.
import * as z from 'zod'
import type { Bot } from '../../../shared/bot-types'
import {
  CalendarGetParams,
  CalendarListParams,
  ContactsFindParams,
  GmailReadParams,
  GmailSearchParams
} from '../../../shared/rpc-contract/google-read-params'
import {
  CalendarCreateParams,
  CalendarRespondParams,
  GmailDraftParams,
  GmailModifyParams
} from '../../../shared/rpc-contract/google-write-params'
import {
  DocsAppendParams,
  DocsCreateParams,
  DocsReadParams,
  DriveReadParams,
  DriveSearchParams,
  SheetsAppendParams,
  SheetsReadParams,
  SheetsUpsertParams
} from '../../../shared/rpc-contract/google-files-params'
import { onlyToPeople } from '../../../shared/bots/standing-instruction-alone'
import type { StandingRead, StandingStep } from '../../../shared/bots/standing-instruction'
import { googleApi, type GoogleApi, GoogleToolError } from '../../google/google-api-client'
import { getCalendarEvent, listCalendarEvents } from '../../google/google-calendar-read'
import { createCalendarEvent, respondToCalendarEvent } from '../../google/google-calendar-write'
import { findContacts } from '../../google/google-contacts-read'
import { appendDoc, createDoc, readDoc } from '../../google/google-docs'
import { searchDrive } from '../../google/google-drive'
import { readDrive } from '../../google/google-drive-read'
import { readGmail, searchGmail } from '../../google/google-gmail-read'
import { modifyGmail, saveGmailDraft, sendGmailDraft } from '../../google/google-gmail-write'
import { appendSheet, readSheet, upsertSheet } from '../../google/google-sheets'
import { botGoogleAccount } from '../../runtime/rpc/google-caller-api'
import { botGoogleRefusal } from '../bot-google-access'
import type { StandingOutcome } from '../standing-instruction-actions'
import { StandingTargetRefused } from './standing-target-refused'
import { shapeOfJsonSchema, type StandingShape } from './standing-tool-definition'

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
        throw new StandingTargetRefused(`${issue?.path.join('.') || 'Input'}: ${issue?.message}`)
      }
      return run(api, parsed.data)
    }
  }
}

const now = () => Date.now()

const READS: Record<GoogleRead, Operation> = {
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

const STEPS: Record<Exclude<GoogleStep, 'gmail.draft' | 'gmail.send'>, Operation> = {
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

// Not a run's to fill in: a file, or another draft than the one it makes.
const HELD_BACK = new Set(['draft', 'attachments'])

/** What a Google read or step takes; null for one there isn't. */
export function googleStandingShape(name: string): StandingShape | null {
  const operations: Record<string, Pick<Operation, 'schema'>> = {
    ...READS,
    ...STEPS,
    'gmail.draft': { schema: GmailDraftParams },
    'gmail.send': { schema: GmailDraftParams }
  }
  if (!Object.hasOwn(operations, name)) {
    return null
  }
  const { schema } = operations[name]
  const shape = shapeOfJsonSchema(z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }))
  return {
    ...shape,
    closed: true,
    properties: Object.fromEntries(
      Object.entries(shape.properties).filter(([field]) => !HELD_BACK.has(field))
    )
  }
}

const accountOf = (input: Record<string, unknown>) =>
  typeof input.account === 'string' ? input.account.trim().toLowerCase() : undefined

async function apiOf(bot: Bot, account: string | undefined): Promise<GoogleApi> {
  if (botGoogleRefusal(bot)) {
    throw new StandingTargetRefused(`Google is off for ${bot.name}.`)
  }
  try {
    return await googleApi(await botGoogleAccount(bot, account))
  } catch (error) {
    // Signed out, or an account this colleague may not use: nothing was asked of Google.
    throw new StandingTargetRefused(error instanceof Error ? error.message : 'Google refused it.')
  }
}

const linkOf = (result: unknown): string | undefined => {
  const link =
    typeof result === 'object' && result !== null && 'link' in result ? result.link : undefined
  return typeof link === 'string' && link.startsWith('https://') ? link : undefined
}

export async function readFromGoogle(
  bot: Bot,
  target: Extract<StandingRead['target'], { via: 'google' }>,
  input: Record<string, unknown>
): Promise<unknown> {
  return READS[target.operation].run(await apiOf(bot, accountOf(input)), input)
}

export async function stepInGoogle(
  bot: Bot,
  step: StandingStep,
  operationName: GoogleStep,
  input: Record<string, unknown>,
  { hold }: { hold: boolean },
  api?: GoogleApi
): Promise<StandingOutcome> {
  const google = api ?? (await apiOf(bot, accountOf(input)))
  if (operationName !== 'gmail.draft' && operationName !== 'gmail.send') {
    const link = linkOf(await STEPS[operationName].run(google, input))
    return { status: 'done', summary: 'Done', ...(link ? { link } : {}) }
  }
  const { draft: _never, ...fields } = input
  const parsed = GmailDraftParams.safeParse(fields)
  if (!parsed.success) {
    throw new StandingTargetRefused('That email is missing something: check who it goes to.')
  }
  const saved = await saveGmailDraft(google, parsed.data)
  const everyone = [...saved.to, ...saved.cc, ...saved.bcc]
  // The saved draft says who it really goes to; a reply takes that from the email, not the run.
  const sends = operationName === 'gmail.send' && !hold && onlyToPeople(step.people, everyone)
  if (!sends) {
    return {
      status: 'draft',
      summary: `Draft to ${everyone.join(', ') || 'nobody yet'}: ${saved.subject || 'no subject'}`,
      link: saved.link,
      draftRef: `${google.email} ${saved.ref}`
    }
  }
  return sendDraft(google, saved.ref)
}

async function sendDraft(api: GoogleApi, ref: string): Promise<StandingOutcome> {
  const sent = await sendGmailDraft(api, ref)
  return {
    status: 'done',
    summary: `Sent to ${[...sent.to, ...sent.cc, ...sent.bcc].join(', ')}: ${sent.subject}`
  }
}

/** The owner's Send: the draft as it is in Gmail now, from the account it was saved in. */
export async function sendSavedDraft(bot: Bot, draftRef: string): Promise<StandingOutcome> {
  const [account, ref] = draftRef.split(' ')
  if (!account || !ref) {
    throw new StandingTargetRefused('That draft is gone.')
  }
  return sendDraft(await apiOf(bot, account), ref)
}

/** Whether Google certainly changed nothing. */
export function googleRefusedOutright(error: unknown): boolean {
  return error instanceof GoogleToolError && !error.uncertain && (error.status ?? 400) < 500
}
