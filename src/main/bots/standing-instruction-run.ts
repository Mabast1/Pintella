// One run of a standing instruction: the run says what it wants in JSON, the app reads and acts for
// it, and answers, until it is done or a limit ends it.
import type { AutomationRunEvent } from '../../shared/automation-event-triggers'
import type { Bot } from '../../shared/bot-types'
import {
  mergedStepInput,
  STANDING_LIMITS,
  type StandingInstruction,
  type StandingRead,
  stepInputError
} from '../../shared/bots/standing-instruction'
import type {
  StandingLogEntry,
  StandingResult
} from '../../shared/bots/standing-instruction-log-entry'
import { standingFilledText } from '../../shared/bots/standing-instruction-words'
import { brandAgentProse } from '../../shared/branding/product-brand'
import { errorMessage } from '../../shared/errors/error-message'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import {
  runMayContinue,
  type StandingAnswer,
  type StandingInstructionActions,
  type StandingRun
} from './standing-instruction-actions'
import { withEventValue, withRunAccount } from './standing-instruction-input'
import type { StandingInstructionLog } from './standing-instruction-log'
import {
  parseStandingReply,
  REPLY_FORMAT_AGAIN,
  type StandingReply,
  type StandingRunAnswer,
  standingRunNext,
  standingRunOpening
} from './standing-instruction-prompt'
import type { StandingInstructionStore } from './standing-instruction-store'

/** What one read or the event itself may put before the run. */
const MAX_CONTENT_CHARS = 20_000
const MAX_TURNS = 12
const EARLIER_LINES = 40
const EARLIER: ReadonlySet<StandingResult> = new Set(['done', 'told', 'waiting', 'skipped'])

export type StandingConversation = {
  /** Sends the run's next message; its reply, or an error when the turn didn't finish. */
  say(text: string): Promise<string>
}

export type StandingRunDeps = {
  store: Pick<StandingInstructionStore, 'get' | 'paused'>
  log: Pick<StandingInstructionLog, 'append' | 'read'>
  actions: Pick<StandingInstructionActions, 'act' | 'tell'>
  read: (botId: string, read: StandingRead, input: Record<string, unknown>) => Promise<unknown>
  now: () => number
}

export type StandingRunRequest = {
  bot: Bot
  instruction: StandingInstruction
  runId: string
  event: AutomationRunEvent | undefined
  /** Started with Try it now. */
  manual: boolean
  /** When it was due. */
  due: number
}

export type StandingRunEnd = {
  ok: boolean
  counts: Record<'done' | 'waiting' | 'told' | 'failed', number>
  error?: string
}

/** What a pinned "{{event}}" stands for: the reference the app itself holds, never the event's words. */
export function standingEventValue(event: AutomationRunEvent | undefined): string | undefined {
  if (event?.source === 'gmail' && event.google) {
    const prefix = `gmail:${event.google.account}:`
    const id = event.key.startsWith(prefix) ? event.key.slice(prefix.length) : ''
    return /^[A-Za-z0-9]+$/.test(id) ? `gmail:msg:${id}` : event.google.ref
  }
  return event?.google?.ref ?? (event?.source === 'webhook' ? undefined : event?.url)
}

export function newStandingRun({
  instruction,
  runId,
  event
}: Pick<StandingRunRequest, 'instruction' | 'runId' | 'event'>): StandingRun {
  return {
    runId,
    instructionId: instruction.id,
    revision: instruction.revision,
    occasion: event?.key ?? null,
    cause: event ? [event.actor, event.place].filter(Boolean).join(' · ') || event.source : '',
    eventValue: standingEventValue(event),
    ...(event?.google ? { account: event.google.account } : {}),
    steps: 0,
    reads: 0
  }
}

/** The event in full, read by the app; what the event itself carried when that fails. */
async function eventText(
  deps: StandingRunDeps,
  bot: Bot,
  event: AutomationRunEvent | undefined
): Promise<string | null> {
  if (!event?.google) {
    return null
  }
  const operation = event.source === 'gmail' ? 'gmail.read' : 'calendar.get'
  try {
    const found = await deps.read(
      bot.id,
      { id: 'event', label: 'event', target: { via: 'google', operation }, pinned: {}, open: [] },
      { ref: event.google.ref, account: event.google.account }
    )
    return contentOf(found)
  } catch (error) {
    console.warn('[bots] could not read what started a standing instruction', error)
    return null
  }
}

function contentOf(found: unknown): string {
  const text = typeof found === 'string' ? found : (JSON.stringify(found, null, 1) ?? '')
  return text.length > MAX_CONTENT_CHARS
    ? `${sliceAtCodeUnitLimit(text, MAX_CONTENT_CHARS)}\n(cut here: too long to show whole)`
    : text
}

/** What this instruction already handled, oldest first, so a schedule never repeats itself. */
function earlierLines(
  entries: readonly StandingLogEntry[],
  steps: StandingInstruction['steps']
): string[] {
  return entries
    .filter(({ result, seen }) => EARLIER.has(result) && !seen)
    .slice(0, EARLIER_LINES)
    .toReversed()
    .map((entry) =>
      [
        new Date(entry.at).toISOString(),
        entry.label,
        entry.item,
        entry.result === 'skipped' ? 'your owner skipped it' : entry.summary?.slice(0, 200),
        entry.stepId ? standingFilledText(entry, steps) : null
      ]
        .filter(Boolean)
        .join(' | ')
    )
}

export async function runStandingInstruction(
  deps: StandingRunDeps,
  request: StandingRunRequest,
  conversation: StandingConversation
): Promise<StandingRunEnd> {
  const { bot, instruction, event } = request
  const run = newStandingRun(request)
  const counts: StandingRunEnd['counts'] = { done: 0, waiting: 0, told: 0, failed: 0 }
  const end = (error?: string): StandingRunEnd => {
    deps.log.append({
      ...lineOf(run),
      at: deps.now(),
      key: `run:${run.runId}`,
      label: 'Run',
      result: 'ended',
      ...(error ? { summary: error } : {})
    })
    return { ok: error === undefined, counts, ...(error ? { error } : {}) }
  }
  let message = standingRunOpening({
    bot,
    instruction,
    event,
    manual: request.manual,
    due: new Date(request.due).toString(),
    eventText: await eventText(deps, bot, event),
    eventValue: run.eventValue,
    earlier: event ? [] : earlierLines(deps.log.read(instruction.id, 400), instruction.steps),
    now: new Date(deps.now()).toString()
  })
  let misread = 0
  for (let turn = 0; turn < MAX_TURNS; turn += 1) {
    const allowed = runMayContinue(deps.store, run)
    if ('stopped' in allowed) {
      return end(allowed.stopped)
    }
    let reply: StandingReply | null
    try {
      reply = parseStandingReply(await conversation.say(message))
    } catch (error) {
      return end(brandAgentProse(errorMessage(error)))
    }
    if (!reply) {
      misread += 1
      if (misread > 1) {
        return end("The colleague's answer couldn't be read.")
      }
      message = REPLY_FORMAT_AGAIN
      continue
    }
    const answers: StandingRunAnswer[] = []
    for (const { text, item } of reply.tell) {
      const answer = deps.actions.tell(run, text, item)
      if (answer.status === 'stopped') {
        return end(answer.summary)
      }
      if (answer.status === 'told') {
        counts.told += 1
      } else {
        answers.push({ id: 'tell', ...answer })
      }
    }
    for (const { id, input, item } of reply.act) {
      const answer = await deps.actions.act(run, id, input, item)
      if (answer.status === 'stopped') {
        return end(answer.summary)
      }
      count(counts, answer)
      answers.push({ id, ...answer })
    }
    for (const { id, input } of reply.read) {
      const current = runMayContinue(deps.store, run)
      if ('stopped' in current) {
        return end(current.stopped)
      }
      answers.push({ id, ...(await readFor(deps, bot, current.instruction, run, id, input)) })
    }
    // A step that failed gets one more look, even from a run that thought it was finished.
    if (answers.length === 0 || (reply.done && answers.every(({ status }) => settled(status)))) {
      return end()
    }
    message = standingRunNext(answers)
  }
  return end('It took too many turns, so it was stopped.')
}

const settled = (status: string): boolean => ['done', 'waiting', 'told', 'unknown'].includes(status)

function count(counts: StandingRunEnd['counts'], { status }: StandingAnswer): void {
  if (status === 'done' || status === 'waiting' || status === 'told') {
    counts[status] += 1
  } else if (status === 'failed' || status === 'unknown') {
    counts.failed += 1
  }
}

const lineOf = (run: StandingRun) => ({
  instructionId: run.instructionId,
  revision: run.revision,
  runId: run.runId,
  by: 'colleague' as const,
  ...(run.cause ? { cause: run.cause } : {})
})

async function readFor(
  deps: StandingRunDeps,
  bot: Bot,
  instruction: StandingInstruction,
  run: StandingRun,
  id: string,
  input: Record<string, unknown>
): Promise<Omit<StandingRunAnswer, 'id'>> {
  const read = instruction.reads.find((entry) => entry.id === id)
  if (!read) {
    return { status: 'refused', summary: 'Your owner never confirmed that read.' }
  }
  if (run.reads >= STANDING_LIMITS.readsPerRun) {
    return { status: 'refused', summary: `A run reads at most ${STANDING_LIMITS.readsPerRun}.` }
  }
  run.reads += 1
  const inputError = stepInputError(read, input)
  const pinned = withEventValue(read.pinned, run.eventValue)
  if (inputError || !pinned) {
    return { status: 'refused', summary: inputError ?? 'Nothing started this run to read.' }
  }
  const line = { ...lineOf(run), key: `read:${run.runId}:${run.reads}`, label: read.label }
  try {
    const content = contentOf(
      await deps.read(bot.id, read, withRunAccount(read, run, mergedStepInput({ pinned }, input)))
    )
    deps.log.append({ ...line, at: deps.now(), result: 'read' })
    return { status: 'found', content }
  } catch (error) {
    const summary = errorMessage(error)
    deps.log.append({ ...line, at: deps.now(), result: 'failed', summary })
    return { status: 'failed', summary }
  }
}
