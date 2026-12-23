// The one place a standing instruction changes anything. A run asks for a step; the app checks it
// against what the owner confirmed, then does it, asks the owner, or refuses.
import {
  mergedStepInput,
  ownerCheckReason,
  STANDING_LIMITS,
  type StandingInstruction,
  type StandingStep,
  stepInputError
} from '../../shared/bots/standing-instruction'
import type { StandingLogEntry } from '../../shared/bots/standing-instruction-log-entry'
import { alreadyText } from './standing-instruction-already'
import { withEventValue, withRunAccount } from './standing-instruction-input'
import type { StandingInstructionLog } from './standing-instruction-log'
import type { StandingInstructionStore } from './standing-instruction-store'
import { endWaiting, waitedTooLong } from './standing-instruction-waiting'

const DAY_MS = 24 * 60 * 60 * 1000

/** Starts the key of an email a try takes; the real run may have handled that email already. */
export const TRIED_EVENT = 'try:'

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
  log: Pick<
    StandingInstructionLog,
    'append' | 'last' | 'actionsSince' | 'actedInAnotherRun' | 'waiting'
  >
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
    return { stopped: 'This standing instruction was removed.' }
  }
  if (store.paused() || !instruction.enabled) {
    return { stopped: 'This standing instruction was switched off.' }
  }
  return instruction.revision === run.revision
    ? { instruction }
    : { stopped: 'This standing instruction was changed during the run.' }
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
      return this.refuse(
        run,
        'A step that was never confirmed',
        "You never confirmed this step, so it wasn't done.",
        'Your owner never confirmed that step.'
      )
    }
    if (run.steps >= STANDING_LIMITS.stepsPerRun) {
      return refused(`A run does at most ${STANDING_LIMITS.stepsPerRun} steps.`)
    }
    run.steps += 1
    const inputError = stepInputError(step, input)
    if (inputError) {
      return this.refuse(run, step.label, inputError)
    }
    const pinned = withEventValue(step.pinned, run.eventValue)
    if (!pinned) {
      return refused('This step works on the email or event that starts a run; nothing did.')
    }
    const key = actionKey(run, step.id, item)
    const before = log.last(key)
    if (before && before.result !== 'failed') {
      return refused(alreadyText(before, step))
    }
    // An item is named by the run, so another run may name the same thing differently.
    if (run.occasion !== null && log.actedInAnotherRun(actionKey(run, step.id), run.runId)) {
      return refused('An earlier run already handled this.')
    }
    if (step.permission !== 'tell' && this.overToday(instruction.id)) {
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
    if (step.permission === 'tell') {
      log.append({ ...entry, at: now(), by: 'colleague', result: 'told', summary: step.label })
      return { status: 'told', summary: 'The owner only wants to hear about this. Not done.' }
    }
    const asks =
      step.permission === 'ask' ||
      run.occasion?.startsWith(TRIED_EVENT) ||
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

  /** Notes something for the owner, unless this was already told or the run said too much. */
  tell(run: StandingRun, text: string, item?: string): StandingAnswer {
    const { log, now, store } = this.deps
    const current = runMayContinue(store, run)
    if ('stopped' in current) {
      return stopped(current.stopped)
    }
    run.told = (run.told ?? 0) + 1
    // Without an item each line of one event is its own.
    const key = actionKey(run, 'tell', item ?? (run.told > 1 ? `line ${run.told}` : undefined))
    if (run.told > STANDING_LIMITS.stepsPerRun) {
      return refused(`A run tells its owner at most ${STANDING_LIMITS.stepsPerRun} things.`)
    }
    const before = log.last(key)
    if (before) {
      return refused(alreadyText(before))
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
    return { status: 'told', summary: 'Your owner sees it.' }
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

  /** Drops a waiting action, or marks news as seen. */
  skip(key: string): StandingAnswer {
    const news = this.deps.log.last(key)
    if (news?.result === 'told' || news?.result === 'unknown') {
      this.deps.log.append({ ...news, seen: true })
      return { status: 'done', summary: 'Seen.' }
    }
    const waiting = this.waiting(key)
    if ('status' in waiting) {
      return waiting
    }
    endWaiting(this.deps.log, waiting.entry, 'skipped', this.deps.now())
    return { status: 'done', summary: 'Skipped.' }
  }

  private waiting(key: string): { entry: StandingLogEntry; step: StandingStep } | StandingAnswer {
    const entry = this.deps.log.last(key)
    if (entry?.result !== 'waiting' || !entry.step) {
      return refused('This was already answered.')
    }
    if (waitedTooLong(entry, this.deps.now())) {
      endWaiting(this.deps.log, entry, 'expired', this.deps.now())
      return refused(
        `This waited more than ${STANDING_LIMITS.waitingDays} days, so it was dropped.`
      )
    }
    return { entry, step: entry.step }
  }

  /** Done and asked alike, so a flood of email can't bury the owner in questions either. */
  private overToday(instructionId: string): boolean {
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

  /** `summary` is what the owner reads later; `answer` what the run hears, when that differs. */
  private refuse(
    run: StandingRun,
    label: string,
    summary: string,
    answer = summary
  ): StandingAnswer {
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
    return refused(answer)
  }
}

const isGoogle = ({ target }: StandingStep, operation: string): boolean =>
  target.via === 'google' && target.operation === operation

/** One action per step for each event, or for each item where the run names one. */
function actionKey(run: StandingRun, stepId: string, item?: string): string {
  const named = item?.trim().toLowerCase()
  const about =
    run.occasion === null
      ? named
        ? ['item', named]
        : ['run', run.runId]
      : ['event', run.occasion, ...(named ? [named] : [])]
  return JSON.stringify([run.instructionId, stepId, ...about])
}
