// A standing instruction: what a colleague watches and does without a project, as its owner
// confirmed it on a card. The app holds every run to this record; the run itself has no tools.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { CONNECTOR_SOURCES } from '../connectors/external-conversation-link'
import { AutomationEventTriggers } from '../rpc-contract/automation-bot-params'
import { runsAloneError } from './standing-instruction-alone'

export { ownerCheckReason, runsAloneError } from './standing-instruction-alone'

export const STANDING_LIMITS = {
  stepsPerRun: 10,
  readsPerRun: 10,
  actionsPerDay: 50,
  runsPerDay: 100,
  trialActions: 3,
  waitingDays: 7,
  logDays: 90,
  perBot: 20
} as const

/** A pinned value the app fills in from whatever started the run, never from the run's own words. */
export const EVENT_VALUE = '{{event}}'

export const STANDING_PERMISSIONS = ['do', 'ask', 'tell'] as const
export type StandingPermission = (typeof STANDING_PERMISSIONS)[number]

export const GOOGLE_STANDING_READS = [
  'gmail.search',
  'gmail.read',
  'calendar.list',
  'calendar.get',
  'drive.search',
  'drive.read',
  'docs.read',
  'sheets.read',
  'contacts.find'
] as const
export const GOOGLE_STANDING_STEPS = [
  'gmail.draft',
  'gmail.send',
  'gmail.modify',
  'calendar.create',
  'calendar.respond',
  'docs.create',
  'docs.append',
  'sheets.append',
  'sheets.upsert'
] as const
export const CONNECTOR_STANDING_READS = ['read', 'find', 'check'] as const
export const CONNECTOR_STANDING_STEPS = ['post', 'react', 'edit', 'set'] as const

// Tools that run other tools, code or a shell: naming one would confirm anything at all.
const META_TOOL =
  /(^|_)(multi_execute|execute_tool|search_tools|manage_connections|remote_(bash|workbench|shell)|workbench|bash|shell|run_code|exec(ute)?_(code|command|script))/i

const Id = lazyZodSchema(() => z.string().min(1).max(80))
const Name = lazyZodSchema(() => z.string().min(1).max(200))
const Tool = lazyZodSchema(() =>
  Name.refine((tool) => !META_TOOL.test(tool), 'That tool can run other tools; name the real one.')
)

function httpsOrigin(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.origin === value
  } catch {
    return false
  }
}

// The app sets these itself; a card that set one could change where or how the request goes.
const OWN_HEADERS = /^(host|cookie|content-.*|transfer-encoding|connection|upgrade|proxy-.*)$/i
const HeaderName = lazyZodSchema(() =>
  z
    .string()
    .regex(/^[A-Za-z0-9-]{1,80}$/)
    .refine((name) => !OWN_HEADERS.test(name), 'The app sets that header itself.')
)

const createHttpFields = () => ({
  via: z.literal('http'),
  origin: z.string().max(300).refine(httpsOrigin, 'An API address starts with https://.'),
  path: z
    .string()
    .max(1000)
    .regex(/^\/(?![/\\])[^\s\\#?]*$/, 'An API path starts with one /.'),
  /** Fixed headers an API asks for, such as its version. */
  headers: z
    .record(
      HeaderName,
      z
        .string()
        .max(500)
        .regex(/^[\x20-\x7e]*$/)
    )
    .optional(),
  /** Which saved key goes in which header; the key itself is never in this record. */
  auth: z
    .object({
      secretRef: Id,
      header: HeaderName,
      prefix: z.string().max(20)
    })
    .optional()
})

const createTargets = () => ({
  mcp: z.object({ via: z.literal('mcp'), serverId: Name, tool: Tool, definitionHash: Name }),
  composio: z.object({
    via: z.literal('composio'),
    toolkit: Name,
    tool: Tool,
    definitionHash: Name
  })
})

const ReadTarget = lazyZodSchema(() => {
  const { mcp, composio } = createTargets()
  return z.discriminatedUnion('via', [
    z.object({ via: z.literal('google'), operation: z.enum(GOOGLE_STANDING_READS) }),
    z.object({
      via: z.literal('connector'),
      source: z.enum(CONNECTOR_SOURCES),
      verb: z.enum(CONNECTOR_STANDING_READS)
    }),
    mcp,
    composio,
    z.object({ ...createHttpFields(), method: z.literal('GET') })
  ])
})

const StepTarget = lazyZodSchema(() => {
  const { mcp, composio } = createTargets()
  return z.discriminatedUnion('via', [
    z.object({ via: z.literal('google'), operation: z.enum(GOOGLE_STANDING_STEPS) }),
    z.object({
      via: z.literal('connector'),
      source: z.enum(CONNECTOR_SOURCES),
      verb: z.enum(CONNECTOR_STANDING_STEPS)
    }),
    mcp,
    composio,
    z.object({ ...createHttpFields(), method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) })
  ])
})

const createInputFields = () => ({
  id: Id,
  /** What it does, in the owner's words. */
  label: Name,
  /** Fixed when the owner confirmed; a run can never change these. */
  pinned: z.record(z.string(), z.unknown()),
  /** The only fields a run fills in. */
  open: z.array(Name).max(40),
  /** What each open field takes, as JSON Schema, from the tool as it was when confirmed. */
  fields: z.record(z.string(), z.unknown()).optional()
})

type InputFields = { pinned: Record<string, unknown>; open: string[] }
const PINNED_AND_OPEN = 'A field is either fixed or open.'
const bothPinnedAndOpen = ({ pinned, open }: InputFields) =>
  open.some((field) => Object.hasOwn(pinned, field))

export const StandingReadSchema = lazyZodSchema(() =>
  z
    .object({
      ...createInputFields(),
      target: ReadTarget,
      /** Its own app doesn't say it only looks things up, and the card tells the owner so. */
      mayChange: z.boolean().optional()
    })
    .refine((read) => !bothPinnedAndOpen(read), PINNED_AND_OPEN)
)

export const StandingStepSchema = lazyZodSchema(() =>
  z
    .object({
      ...createInputFields(),
      target: StepTarget,
      permission: z.enum(STANDING_PERMISSIONS),
      /** The only addresses this step may write to without asking. */
      people: z.array(z.string().trim().toLowerCase().email()).max(50).optional()
    })
    .superRefine((step, context) => {
      if (bothPinnedAndOpen(step)) {
        context.addIssue({ code: 'custom', message: PINNED_AND_OPEN })
      }
      const error = step.permission === 'do' ? runsAloneError(step) : null
      if (error) {
        context.addIssue({ code: 'custom', message: error })
      }
    })
)

export const StandingWatchSchema = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('event'),
      triggers: AutomationEventTriggers.unwrap().min(1).max(10)
    }),
    z.object({
      kind: z.literal('schedule'),
      rrule: z.string().min(1).max(500),
      dtstart: z.number(),
      timezone: z.string().min(1).max(100)
    })
  ])
)

/** What a card proposes and its owner confirms; the rest of the record is the app's own. */
export const createStandingTermsFields = () => ({
  /** A few words the owner finds it by. */
  name: z.string().trim().min(1).max(80),
  words: z.string().trim().min(1).max(2000),
  watch: StandingWatchSchema,
  reads: z.array(StandingReadSchema).max(20),
  steps: z.array(StandingStepSchema).min(1).max(20)
})

export function repeatedStandingId(terms: {
  reads: readonly { id: string }[]
  steps: readonly { id: string }[]
}): boolean {
  const ids = [...terms.reads, ...terms.steps].map((entry) => entry.id)
  return new Set(ids).size !== ids.length
}

export const StandingInstructionSchema = lazyZodSchema(() =>
  z
    .object({
      id: Id,
      botId: Id,
      ...createStandingTermsFields(),
      /** Raised on every change, so a run started under older terms stops. */
      revision: z.number().int().positive(),
      enabled: z.boolean(),
      automationId: z.string().nullable(),
      confirmedAt: z.number(),
      /** Actions left that ask first, whatever their permission. */
      trialLeft: z.number().int().min(0).max(STANDING_LIMITS.trialActions)
    })
    .refine((entry) => !repeatedStandingId(entry), 'Two steps share an id.')
)

/** The `{name}` parts of an API's path, filled in from fields of the same name. */
export const pathFields = (path: string): string[] =>
  [...path.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map(([, name]) => name)

export type StandingRead = z.infer<typeof StandingReadSchema>
export type StandingStep = z.infer<typeof StandingStepSchema>
export type StandingTarget = StandingRead['target'] | StandingStep['target']
export type StandingWatch = z.infer<typeof StandingWatchSchema>
export type StandingInstruction = z.infer<typeof StandingInstructionSchema>

/** Why the app won't take a run's input: only fields the card left open. Null when it may. */
export function stepInputError(
  step: Pick<StandingStep, 'pinned' | 'open'>,
  input: Record<string, unknown>
): string | null {
  for (const field of Object.keys(input)) {
    if (Object.hasOwn(step.pinned, field)) {
      return `"${field}" was fixed by the owner and can't be changed.`
    }
    if (!step.open.includes(field)) {
      return `"${field}" isn't one of this step's fields.`
    }
  }
  return null
}

export function mergedStepInput(
  step: Pick<StandingStep, 'pinned'>,
  input: Record<string, unknown>
): Record<string, unknown> {
  return { ...input, ...step.pinned }
}
