// A standing instruction's Google reads and steps, as the colleague's own Google access allows.
import type { Bot } from '../../../shared/bot-types'
import { onlyToPeople } from '../../../shared/bots/standing-instruction-alone'
import type { StandingRead, StandingStep } from '../../../shared/bots/standing-instruction'
import type { GoogleApi } from '../../google/google-api-client'
import { botGoogleRefusal } from '../connectors/bot-google-access'
import type { StandingOutcome } from '../standing-instruction-actions'
import { StandingTargetRefused } from './standing-target-refused'
import { shapeOfJsonSchema, type StandingShape } from './standing-tool-definition'

type GoogleStep = Extract<StandingStep['target'], { via: 'google' }>['operation']

const googleCalls = () => import('../../google/google-standing-calls')

// Not a run's to fill in: a file, or another draft than the one it makes.
const HELD_BACK = new Set(['draft', 'attachments'])

/** What a Google read or step takes; null for one there isn't. */
export async function googleStandingShape(name: string): Promise<StandingShape | null> {
  const schema = (await googleCalls()).standingInputSchema(name)
  if (schema === null) {
    return null
  }
  const shape = shapeOfJsonSchema(schema)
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
    const [{ googleApi }, { botGoogleAccount }] = await Promise.all([
      googleCalls(),
      import('../../runtime/rpc/google-caller-api')
    ])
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
  const { STANDING_READS } = await googleCalls()
  return STANDING_READS[target.operation].run(await apiOf(bot, accountOf(input)), input)
}

export async function stepInGoogle(
  bot: Bot,
  step: StandingStep,
  operationName: GoogleStep,
  input: Record<string, unknown>,
  { hold }: { hold: boolean },
  api?: GoogleApi
): Promise<StandingOutcome> {
  const calls = await googleCalls()
  const google = api ?? (await apiOf(bot, accountOf(input)))
  if (operationName !== 'gmail.draft' && operationName !== 'gmail.send') {
    const link = linkOf(await calls.STANDING_STEPS[operationName].run(google, input))
    return { status: 'done', summary: 'Done', ...(link ? { link } : {}) }
  }
  const { draft: _never, ...fields } = input
  const parsed = calls.GmailDraftParams.safeParse(fields)
  if (!parsed.success) {
    throw new StandingTargetRefused('That email is missing something: check who it goes to.')
  }
  const saved = await calls.saveGmailDraft(google, parsed.data)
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
  const { sendGmailDraft } = await googleCalls()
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
export async function googleRefusedOutright(error: unknown): Promise<boolean> {
  const { GoogleToolError } = await googleCalls()
  return error instanceof GoogleToolError && !error.uncertain && (error.status ?? 400) < 500
}
