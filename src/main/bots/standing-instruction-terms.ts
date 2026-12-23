// Turns what a colleague proposes into the exact terms its owner sees: every tool is looked up as it
// is now, every field accounted for. Anything that doesn't hold together goes back to the colleague.
import { randomUUID } from 'node:crypto'
import type { Bot } from '../../shared/bot-types'
import { isWebhookTrigger } from '../../shared/automation-event-triggers'
import {
  EVENT_VALUE,
  pathFields,
  type StandingInstruction,
  type StandingRead,
  type StandingTarget
} from '../../shared/bots/standing-instruction'
import {
  type StandingDraft,
  type StandingDraftEntry,
  type StandingTerms,
  StandingTermsSchema
} from '../../shared/bots/standing-instruction-proposal'
import { wordsOf } from '../../shared/bots/standing-instruction-alone'
import { containsSecretLike } from '../../shared/crash-reporting/crash-report-redaction'
import { composioTool } from './standing-targets/composio-target'
import { connectorStandingShape } from './standing-targets/connector-target'
import { googleStandingShape } from './standing-targets/google-target'
import { mcpTools } from './standing-targets/mcp-target'
import type { StandingTargetsDeps } from './standing-targets/standing-targets'
import {
  type StandingShape,
  type StandingToolDefinition,
  shapeOfJsonSchema,
  toolDefinitionHash
} from './standing-targets/standing-tool-definition'

/** Said to the colleague, who fixes the proposal and tries again. */
export class StandingTermsRefused extends Error {}

export type StandingTermsDeps = Pick<StandingTargetsDeps, 'mcp' | 'composio'>

type Prepared = {
  target: Record<string, unknown>
  /** Null where the app that takes the step doesn't describe its fields. */
  shape: StandingShape | null
  mayChange?: boolean
}

export async function standingTermsOf(
  deps: StandingTermsDeps,
  bot: Bot,
  draft: StandingDraft,
  before?: StandingInstruction
): Promise<StandingTerms> {
  const hasEventValue = draft.watch.kind === 'event' && !draft.watch.triggers.some(isWebhookTrigger)
  const tools = new Map<string, Promise<StandingToolDefinition[]>>()
  const keys = new Map(savedKeys(before))
  const prepare = async (entry: StandingDraftEntry, read: boolean) => {
    const { target, shape, mayChange } = await prepareTarget(deps, bot, entry, tools, keys)
    checkFields(entry, shape, hasEventValue)
    if (read && mayChange && !soundsLikeLookup(String(target.tool))) {
      throw new StandingTermsRefused(
        `"${entry.id}": ${String(target.tool)} may change things, so it can't be a read. Put it in "steps", or use a tool that only looks things up.`
      )
    }
    return {
      id: entry.id,
      label: entry.label,
      target,
      pinned: entry.set,
      open: entry.open,
      ...(shape
        ? {
            fields: Object.fromEntries(
              entry.open.flatMap((field) =>
                shape.properties[field] === undefined ? [] : [[field, shape.properties[field]]]
              )
            )
          }
        : {}),
      ...(read && mayChange ? { mayChange } : {})
    }
  }
  const terms = StandingTermsSchema.safeParse({
    name: draft.name,
    words: draft.words,
    watch: draft.watch,
    reads: await Promise.all(draft.reads.map((entry) => prepare(entry, true))),
    steps: await Promise.all(
      draft.steps.map(async (entry) => ({
        ...(await prepare(entry, false)),
        permission: entry.permission,
        ...(entry.people?.length ? { people: entry.people } : {})
      }))
    )
  })
  if (!terms.success) {
    const [issue] = terms.error.issues
    const [list, index] = issue.path
    const entry =
      (list === 'reads' || list === 'steps') && typeof index === 'number'
        ? `"${draft[list][index].id}": `
        : ''
    throw new StandingTermsRefused(`${entry}${issue.message}`)
  }
  return terms.data
}

const keyPlace = (origin: string, header: string) => `${origin} ${header.toLowerCase()}`

/** The keys an instruction has already, each only ever for the address it was typed for. */
function savedKeys(instruction: StandingInstruction | undefined): [string, string][] {
  return [...(instruction?.reads ?? []), ...(instruction?.steps ?? [])].flatMap(({ target }) =>
    target.via === 'http' && target.auth
      ? [[keyPlace(target.origin, target.auth.header), target.auth.secretRef]]
      : []
  )
}

async function prepareTarget(
  deps: StandingTermsDeps,
  bot: Bot,
  { id, target, set }: StandingDraftEntry,
  tools: Map<string, Promise<StandingToolDefinition[]>>,
  keys: Map<string, string>
): Promise<Prepared> {
  switch (target.via) {
    case 'google':
      return { target, shape: await googleStandingShape(String(target.operation)) }
    case 'connector':
      return { target, shape: connectorStandingShape(String(target.verb)) }
    case 'mcp': {
      const server = String(target.serverId)
      const listed = tools.get(server) ?? mcpTools(deps.mcp, bot, server)
      tools.set(server, listed)
      const tool = (await listed).find(({ name }) => name === target.tool)
      if (!tool) {
        throw new StandingTermsRefused(
          `"${id}": ${server} has no tool named ${String(target.tool)}.`
        )
      }
      return withDefinition(target, tool)
    }
    case 'composio': {
      const tool = await composioTool(deps.composio, String(target.tool))
      return withDefinition({ ...target, tool: tool.name, toolkit: tool.toolkit }, tool)
    }
    case 'http':
      return { target: httpTarget(id, target, set, keys), shape: null }
  }
}

const withDefinition = (
  target: Record<string, unknown>,
  tool: StandingToolDefinition
): Prepared => ({
  target: { ...target, definitionHash: toolDefinitionHash(tool) },
  shape: shapeOfJsonSchema(tool.inputSchema),
  mayChange: !tool.readOnly
})

function httpTarget(
  id: string,
  target: Record<string, unknown>,
  set: Record<string, unknown>,
  keys: Map<string, string>
): Record<string, unknown> {
  // The key belongs in the card's own field: here it would stay in the chat and on disk in the clear.
  if (containsSecretLike(JSON.stringify([target, set]))) {
    throw new StandingTermsRefused(
      `"${id}" looks like it holds a key. Leave it out and set "auth": your owner types the key on the card.`
    )
  }
  const { auth } = target
  if (typeof auth !== 'object' || auth === null) {
    return target
  }
  const header = 'header' in auth ? String(auth.header) : 'Authorization'
  const prefix =
    'prefix' in auth ? String(auth.prefix) : header === 'Authorization' ? 'Bearer ' : ''
  const place = keyPlace(String(target.origin), header)
  const secretRef = keys.get(place) ?? randomUUID()
  keys.set(place, secretRef)
  return { ...target, auth: { secretRef, header, prefix } }
}

const LOOKUP_WORDS =
  /^(get|list|search|find|read|fetch|lookup|retrieve|view|describe|show|count|check|browse)$/
const CHANGE_WORDS =
  /^(create|add|insert|append|write|update|edit|modify|set|put|patch|upsert|save|upload|delete|remove|archive|trash|clear|move|copy|send|reply|forward|post|publish|share|invite|notify|message|call|run|execute|query|sql|start|stop|cancel|approve|merge|close|open|assign|mark|book|buy|pay|charge|refund|transfer|sign|submit|respond|sync|import|enable|disable|connect|grant|revoke)$/

/** For an app that doesn't mark which tools only look things up: its name has to say so. */
function soundsLikeLookup(tool: string): boolean {
  const words = wordsOf(tool)
  return (
    words.some((word) => LOOKUP_WORDS.test(word)) && !words.some((word) => CHANGE_WORDS.test(word))
  )
}

const listed = (fields: Iterable<string>) => [...fields].join(', ')

function checkFields(
  { id, set, open, target }: StandingDraftEntry,
  shape: StandingShape | null,
  hasEventValue: boolean
): void {
  const given = new Set([...Object.keys(set), ...open])
  if (shape) {
    const known = Object.keys(shape.properties)
    const unknown = shape.closed ? [...given].filter((field) => !known.includes(field)) : []
    if (unknown.length > 0) {
      throw new StandingTermsRefused(
        `"${id}" has no field ${listed(unknown)}. Its fields: ${listed(known)}.`
      )
    }
  }
  const required = shape?.required ?? pathFields(String(target.path ?? ''))
  const missing = required.filter((field) => !given.has(field))
  if (missing.length > 0) {
    throw new StandingTermsRefused(`"${id}" needs ${listed(missing)}: put it in "set" or "open".`)
  }
  if (!hasEventValue && JSON.stringify(set).includes(JSON.stringify(EVENT_VALUE))) {
    throw new StandingTermsRefused(
      `"${id}": only an email, calendar, Slack, GitHub or Linear event fills in ${EVENT_VALUE}. Put that field in "open".`
    )
  }
}

/** The keys these terms name, each with the address it is for. */
export function keysOf(terms: {
  reads: readonly Pick<StandingRead, 'target'>[]
  steps: readonly { target: StandingTarget }[]
}): { ref: string; host: string }[] {
  const keys = new Map(
    [...terms.reads, ...terms.steps].flatMap(({ target }) =>
      target.via === 'http' && target.auth
        ? [[target.auth.secretRef, new URL(target.origin).host] as const]
        : []
    )
  )
  return [...keys].map(([ref, host]) => ({ ref, host }))
}
