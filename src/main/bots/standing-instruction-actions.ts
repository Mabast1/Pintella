// The one place a standing instruction changes anything. A run asks for a step; the app checks it
// against what the owner confirmed, then does it, asks the owner, or refuses.
import {
  EVENT_VALUE,
  mergedStepInput,
  ownerCheckReason,
  STANDING_LIMITS,
  type StandingInstruction,
  type StandingStep,
  stepInputError
} from '../../shared/bots/standing-instruction'
import type { StandingLogEntry } from '../../shared/bots/standing-instruction-log-entry'
import type { StandingInstructionLog } from './standing-instruction-log'
import type { StandingInstructionStore } from './standing-instruction-store'

const DAY_MS = 24 * 60 * 60 * 1000

export type StandingRun = {
  runId: string
  instructionId: string
  /** The terms the run started under; any change since ends it. */
  revision: number
  /** The event that started it, by its own key; null on a schedule, where items carry their own. */
  occasion: string | null
  cause: string
  /** What a fixed "{{event}}" stands for: the email, message or calendar event itself. */
  eventValue: string | undefined
  /** The Google account the event came on. */
  account?: string
  steps: number
  reads: number
  told?: number
}

export type StandingOutcome = {
  /** `draft`: saved, and only the owner sends it. `failed`: nothing changed. */
  status: 'done' | 'draft' | 'failed' | 'unknown'
  summary: string
  link?: string
  draftRef?: string
}

/** `stopped`: the run is over; `refused`: this step isn't happening, others may. */
export type StandingAnswer = {
  status: 'done' | 'waiting' | 'told' | 'failed' | 'unknown' | 'refused' | 'stopped'
  summary: string
}

export type StandingActionDeps = {
  store: Pick<StandingInstructionStore, 'get' | 'paused' | 'trialActionDone'>
  log: Pick<StandingInstructionLog, 'append' | 'last' | 'actionsSince' | 'waiting'>
  now: () => number
  /** `hold`: save anything it would send as a draft. */
  perform: (
    botId: string,
    step: StandingStep,
    input: Record<string, unknown>,
    options: { hold: boolean }
  ) => Promise<StandingOutcome>
  sendDraft: (botId: string, draftRef: string) => Promise<StandingOutcome>
}

const refused = (summary: string): StandingAnswer => ({ status: 'refused', summary })
const stopped = (summary: string): StandingAnswer => ({ status: 'stopped', summary })

/** The instruction while the run may still act on it, or why it may not. */
export function runMayContinue(
  store: Pick<StandingInstructionStore, 'get' | 'paused'>,
  run: Pick<StandingRun, 'instructionId' | 'revision'>
): { instruction: StandingInstruction } | { stopped: string } {
  const instruction = store.get(run.instructionId)
  if (!instruction) {
    return { stopped: 'The owner removed this standing instruction.' }
  }
  if (store.paused() || !instruction.enabled) {
    return { stopped: 'The owner switched this standing instruction off.' }
  }
  return instruction.revision === run.revision
    ? { instruction }
    : { stopped: 'The owner changed this standing instruction while you worked.' }
}

/** Fixed values with the event filled in; null when a run no event started needs one. */
export function withEventValue(
  value: Record<string, unknown>,
  eventValue: string | undefined
): Record<string, unknown> | null {
  let missing = false
  const fill = (entry: unknown): unknown => {
    if (entry === EVENT_VALUE) {
      missing ||= eventValue === undefined
      return eventValue
    }
    return Array.isArray(entry) ? entry.map(fill) : entry
  }
  const filled = Object.fromEntries(
    Object.entries(value).map(([field, entry]) => [field, fill(entry)])
  )
  return missing ? null : filled
}

export class StandingInstructionActions {
  constructor(private readonly deps: StandingActionDeps) {}

  /** `item`: the id of the thing this step is for, when the event or schedule covers several. */
  async act(
    run: StandingRun,
    stepId: string,
    input: Record<string, unknown>,
    item?: string
  ): Promise<StandingAnswer> {
    const { log, now } = this.deps
    const current = runMayContinue(this.deps.store, run)
    if ('stopped' in current) {
      return stopped(current.stopped)
    }
    const { instruction } = current
    const step = instruction.steps.find((entry) => entry.id === stepId)
    if (!step) {
      return this.refuse(run, 'A step that was never confirmed', 'The owner never confirmed that.')
    }
    if (run.steps >= STANDING_LIMITS.stepsPerRun) {
      return refused(`A run does at most ${STANDING_LIMITS.stepsPerRun} steps.`)
    }
    run.steps += 1
    const inputError = stepInputError(step, input)
    if (inputError) {
      return this.refuse(run, step.label, inputError)
    }
    if (step.permission === 'tell') {
      return { status: 'told', summary: 'The owner only wants to hear about this. Not done.' }
    }
    const pinned = withEventValue(step.pinned, run.eventValue)
    if (!pinned) {
      return refused('This step works on the email or event that starts a run; nothing did.')
    }
    const key = actionKey(run, step.id, item)
    const before = log.last(key)
    if (before && before.result !== 'failed') {
      return refused(
        before.result === 'waiting' ? 'The owner was already asked.' : 'This was already done.'
      )
    }
    if (this.overToday(instruction.id)) {
      this.refuse(
        run,
        step.label,
        `The limit of ${STANDING_LIMITS.actionsPerDay} a day is reached.`
      )
      return stopped('The limit for a day is reached. The owner is told.')
    }
    const filled = mergedStepInput({ pinned }, input)
    const merged = withRunAccount(step, run, filled)
    const entry = {
      instructionId: run.instructionId,
      revision: run.revision,
      runId: run.runId,
      key,
      stepId: step.id,
      label: step.label,
      cause: run.cause,
      ...(item ? { item } : {}),
      input: merged
    }
    const asks =
      step.permission === 'ask' ||
      ownerCheckReason(step, input) !== null ||
      // A draft leaves nothing to approve: only its Send button sends it.
      (instruction.trialLeft > 0 && !isGoogle(step, 'gmail.draft'))
    if (asks && !isGoogle(step, 'gmail.send')) {
      log.append({ ...entry, at: now(), by: 'colleague', result: 'waiting', step })
      return { status: 'waiting', summary: 'The owner is asked first.' }
    }
    return this.perform({ ...entry, by: 'colleague', step }, () =>
      this.deps.perform(instruction.botId, step, merged, { hold: asks })
    )
  }

  /** Notes something for the owner; false when this was already told or the run said too much. */
  tell(run: StandingRun, text: string, item?: string): boolean {
    const { log, now } = this.deps
    run.told = (run.told ?? 0) + 1
    // Without an item each line of one event is its own.
    const key = actionKey(run, 'tell', item ?? (run.told > 1 ? `line ${run.told}` : undefined))
    if (log.last(key) || run.told > STANDING_LIMITS.stepsPerRun) {
      return false
    }
    log.append({
      at: now(),
      instructionId: run.instructionId,
      revision: run.revision,
      runId: run.runId,
      key,
      label: 'Told you',
      by: 'colleague',
      result: 'told',
      cause: run.cause,
      ...(item ? { item } : {}),
      summary: text
    })
    return true
  }

  /** The owner's press on a waiting action: exactly what it shows, with any open field edited. */
  async approve(key: string, edited: Record<string, unknown> = {}): Promise<StandingAnswer> {
    const waiting = this.waiting(key)
    if ('status' in waiting) {
      return waiting
    }
    const { entry, step } = waiting
    const instruction = this.deps.store.get(entry.instructionId)
    if (!instruction) {
      return refused('This standing instruction was removed.')
    }
    const inputError = stepInputError(step, edited)
    if (inputError) {
      return refused(inputError)
    }
    const input = { ...entry.input, ...edited }
    const { draftRef } = entry
    const answer = await this.perform({ ...entry, input, step, by: 'owner' }, () =>
      draftRef
        ? this.deps.sendDraft(instruction.botId, draftRef)
        : this.deps.perform(instruction.botId, step, input, { hold: false })
    )
    if (answer.status === 'done') {
      this.deps.store.trialActionDone(entry.instructionId, entry.revision)
    }
    return answer
  }

  skip(key: string): StandingAnswer {
    const waiting = this.waiting(key)
    if ('status' in waiting) {
      return waiting
    }
    this.end(waiting.entry, 'skipped')
    return { status: 'done', summary: 'Skipped.' }
  }

  /** Lets go of what waited longer than 7 days. */
  expireWaiting(): void {
    this.deps.log.waiting().forEach((entry) => {
      if (this.expired(entry)) {
        this.end(entry, 'expired')
      }
    })
  }

  private waiting(key: string): { entry: StandingLogEntry; step: StandingStep } | StandingAnswer {
    const entry = this.deps.log.last(key)
    if (entry?.result !== 'waiting' || !entry.step) {
      return refused('This was already answered.')
    }
    if (this.expired(entry)) {
      this.end(entry, 'expired')
      return refused(
        `This waited more than ${STANDING_LIMITS.waitingDays} days, so it was dropped.`
      )
    }
    return { entry, step: entry.step }
  }

  private expired(entry: StandingLogEntry): boolean {
    return this.deps.now() - entry.at > STANDING_LIMITS.waitingDays * DAY_MS
  }

  private end(entry: StandingLogEntry, result: 'skipped' | 'expired'): void {
    const { step: _step, ...rest } = entry
    this.deps.log.append({ ...rest, at: this.deps.now(), by: 'owner', result })
  }

  /** Done and asked alike, so a flood of email can't bury the owner in questions either. */
  overToday(instructionId: string): boolean {
    const today = this.deps.log.actionsSince(instructionId, this.deps.now() - DAY_MS)
    return today >= STANDING_LIMITS.actionsPerDay
  }

  private async perform(
    entry: Omit<StandingLogEntry, 'at' | 'result'>,
    run: () => Promise<StandingOutcome>
  ): Promise<StandingAnswer> {
    const { log, now } = this.deps
    const { step, ...line } = entry
    // On disk before it leaves the app: a crash from here on never repeats it.
    log.append({ ...line, at: now(), result: 'started' })
    const outcome = await run().catch((error: unknown): StandingOutcome => {
      console.warn('[bots] a standing instruction step gave no clear answer', error)
      return { status: 'unknown', summary: "There was no clear answer, so it isn't tried again." }
    })
    const { status, ...details } = outcome
    // Nothing changed, so the owner may press it again.
    const waits = status === 'draft' || (status === 'failed' && entry.by === 'owner')
    log.append({
      ...line,
      ...details,
      at: now(),
      result: waits ? 'waiting' : status,
      ...(waits && step ? { step } : {})
    })
    return { status: status === 'draft' ? 'waiting' : status, summary: outcome.summary }
  }

  private refuse(run: StandingRun, label: string, summary: string): StandingAnswer {
    this.deps.log.append({
      at: this.deps.now(),
      instructionId: run.instructionId,
      revision: run.revision,
      runId: run.runId,
      key: `refused:${run.runId}:${run.steps}`,
      label,
      by: 'colleague',
      result: 'refused',
      cause: run.cause,
      summary
    })
    return refused(summary)
  }
}

const isGoogle = ({ target }: StandingStep, operation: string): boolean =>
  target.via === 'google' && target.operation === operation

/** One action per step for each event, or for each item where the run names one. */
function actionKey(run: StandingRun, stepId: string, item: string | undefined): string {
  const named = item?.trim().toLowerCase()
  const about =
    run.occasion === null
      ? named
        ? ['item', named]
        : ['run', run.runId]
      : ['event', run.occasion, ...(named ? [named] : [])]
  return JSON.stringify([run.instructionId, stepId, ...about])
}

/** Google input that names no account acts in the one the event came on, not the default. */
export function withRunAccount(
  { target }: { target: { via: string } },
  run: Pick<StandingRun, 'account'>,
  input: Record<string, unknown>
): Record<string, unknown> {
  return target.via === 'google' && run.account && input.account === undefined
    ? { ...input, account: run.account }
    : input
}
