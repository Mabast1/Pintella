// Starts a standing instruction's run for its automation: one at a time for each colleague, in a
// conversation of its own that has no tools.
import { randomUUID } from 'node:crypto'
import type { Automation } from '../../shared/automations/automation-definition'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import type { Bot } from '../../shared/bot-types'
import { OWNER_ACTS_FOR } from '../../shared/bots/access/bot-acts-for'
import { lookAroundSupported } from '../../shared/bots/look-around/bot-look-around'
import { STANDING_LIMITS, type StandingInstruction } from '../../shared/bots/standing-instruction'
import type { StandingResult } from '../../shared/bots/standing-instruction-log-entry'
import { errorMessage } from '../../shared/errors/error-message'
import type { BotAutomationSessions } from '../automations/bot-automation-launch'
import type {
  AutomationBotLauncher,
  AutomationLaunch
} from '../automations/launch/automation-launch'
import { mintAgentSessionOperationId } from '../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import {
  awakeClock,
  type BackgroundRunPower,
  stopUntilIdle
} from './automations/bot-background-run'
import type { BotRunCompletion } from './runs/bot-run-results'
import type { BotRunSend, BotTurnEnd, BotTurnWatch } from './runs/bot-run-turn-watch'
import type { StandingInstructionRecords } from './standing-instruction-records'
import {
  runStandingInstruction,
  type StandingConversation,
  type StandingRunDeps,
  type StandingRunEnd
} from './standing-instruction-run'

const TURN_LIMIT_MS = 5 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

export type StandingLaunchDeps = {
  records: Pick<StandingInstructionRecords, 'store' | 'log' | 'sessions'>
  run: StandingRunDeps
  sessions: Pick<BotAutomationSessions, 'startConversation' | 'sendToSession' | 'release'>
  watchTurns: () => Promise<BotTurnWatch>
  stop: Parameters<typeof stopUntilIdle>[0]
  /** The session is no chat of the colleague's. */
  marked: (sessionId: string) => void
  power: Pick<BackgroundRunPower, 'awakeNow'>
  /** Tells the owner how it went, when there is something to tell. */
  ended: (
    bot: Bot,
    instruction: StandingInstruction,
    end: StandingRunEnd,
    /** `failed`: the run before it did too. */
    of: { failed: boolean; runId: string }
  ) => void
}

const NOTHING: StandingRunEnd['counts'] = { done: 0, waiting: 0, told: 0, failed: 0 }
/** What a run may have left behind it; nothing else is worth keeping it from starting over for. */
const ACTED: ReadonlySet<StandingResult> = new Set([
  'told',
  'waiting',
  'started',
  'done',
  'unknown'
])
const CUT_SHORT =
  'The app closed in the middle of this run. Check what it did; the rest was not done.'

const completionOf = ({ ok, error }: Pick<StandingRunEnd, 'ok' | 'error'>): BotRunCompletion =>
  ok
    ? { status: 'completed', outputSnapshot: null }
    : { status: 'dispatch_failed', error: error ?? null }

type Work = { automation: Automation; run: AutomationRun; bot: Bot }

export class StandingInstructionLauncher {
  private readonly lanes = new Map<string, Promise<unknown>>()

  constructor(private readonly deps: StandingLaunchDeps) {}

  launch = async ({
    automation,
    run,
    target,
    gate
  }: Parameters<AutomationBotLauncher>[0]): Promise<AutomationLaunch> => {
    gate.check()
    const sessionId = randomUUID()
    this.runnable(automation, target.bot)
    return {
      sessionKind: 'chat',
      workspaceId: target.workspaceId,
      workspaceDisplayName: target.bot.name,
      terminalSessionId: null,
      chatSessionId: sessionId,
      completion: this.complete({ automation, run, bot: target.bot }, sessionId, gate.open)
    }
  }

  /** A run the app was closed in the middle of: from its start, unless it already did something. */
  async resume({ signal, ...work }: Work & { signal: AbortSignal }): Promise<BotRunCompletion> {
    const instruction = this.runnable(work.automation, work.bot)
    const { log } = this.deps.records
    const lines = log.ofRun(work.run.id)
    const ended = lines.find(({ result }) => result === 'ended')
    if (ended) {
      return completionOf({ ok: ended.summary === undefined, error: ended.summary })
    }
    if (!lines.some(({ result }) => ACTED.has(result))) {
      return this.complete(work, randomUUID(), () => !signal.aborted)
    }
    const end = { ok: false, counts: NOTHING, error: CUT_SHORT }
    const failed = log.runs(instruction.id, 1)[0]?.summary !== undefined
    this.noteEnd(instruction, work.run.id, CUT_SHORT)
    this.deps.ended(work.bot, instruction, end, { failed, runId: work.run.id })
    return completionOf(end)
  }

  private noteEnd(instruction: StandingInstruction, runId: string, summary: string): void {
    this.deps.records.log.append({
      at: this.deps.run.now(),
      instructionId: instruction.id,
      revision: instruction.revision,
      runId,
      key: `run:${runId}`,
      label: 'Run',
      by: 'colleague',
      result: 'ended',
      summary
    })
  }

  private runnable({ standingInstructionId }: Automation, bot: Bot): StandingInstruction {
    const { store } = this.deps.records
    const instruction = standingInstructionId ? store.get(standingInstructionId) : null
    if (!instruction || instruction.botId !== bot.id) {
      throw new Error('This standing instruction was removed.')
    }
    if (store.paused() || !instruction.enabled) {
      throw new Error('This standing instruction is switched off.')
    }
    if (!lookAroundSupported(bot.agent)) {
      throw new Error('Standing instructions need a colleague that runs on Claude or Codex.')
    }
    return instruction
  }

  private async complete(
    { automation, run, bot }: Work,
    sessionId: string,
    wanted: () => boolean
  ): Promise<BotRunCompletion> {
    const before = this.lanes.get(bot.id) ?? Promise.resolve()
    const work = before
      .catch(() => {})
      .then((): Promise<StandingRunEnd> | StandingRunEnd => {
        // The owner may have changed or stopped it while this waited its turn.
        let instruction: StandingInstruction
        try {
          instruction = this.runnable(automation, bot)
        } catch (error) {
          return { ok: false, counts: NOTHING, error: errorMessage(error) }
        }
        return this.run(bot, instruction, run, sessionId, wanted)
      })
    this.lanes.set(bot.id, work)
    try {
      return completionOf(await work)
    } finally {
      if (this.lanes.get(bot.id) === work) {
        this.lanes.delete(bot.id)
      }
    }
  }

  private async run(
    bot: Bot,
    instruction: StandingInstruction,
    { id, title, event, trigger, scheduledFor }: AutomationRun,
    sessionId: string,
    wanted: () => boolean
  ): Promise<StandingRunEnd> {
    const { log } = this.deps.records
    const ends = log
      .read(instruction.id, STANDING_LIMITS.runsPerDay * 20)
      .filter(({ result }) => result === 'ended')
    const since = this.deps.run.now() - DAY_MS
    const failed = ends[0]?.summary !== undefined
    const finish = (end: StandingRunEnd): StandingRunEnd => {
      this.deps.ended(bot, instruction, end, { failed, runId: id })
      return end
    }
    if (ends.filter(({ at }) => at >= since).length >= STANDING_LIMITS.runsPerDay) {
      const error = `It already ran ${STANDING_LIMITS.runsPerDay} times in a day.`
      if (ends[0]?.summary !== error) {
        this.noteEnd(instruction, id, error)
      }
      return finish({ ok: false, counts: NOTHING, error })
    }
    const conversation = this.conversation(bot, title, sessionId, wanted)
    try {
      const { act, tell } = this.deps.run.actions
      const end = await runStandingInstruction(
        {
          ...this.deps.run,
          actions: {
            act: async (...args) =>
              wanted()
                ? act.apply(this.deps.run.actions, args)
                : { status: 'stopped', summary: 'This run was stopped.' },
            tell: (...args) => tell.apply(this.deps.run.actions, args)
          }
        },
        { bot, instruction, runId: id, event, manual: trigger === 'manual', due: scheduledFor },
        conversation
      )
      return finish(end)
    } finally {
      void this.deps.sessions.release(sessionId)
    }
  }

  private conversation(
    bot: Bot,
    title: string,
    sessionId: string,
    wanted: () => boolean
  ): StandingConversation {
    let begun = false
    const send = (text: string): Promise<BotRunSend> => {
      const everything: [number, number] = [0, text.length]
      const fields = {
        // The chat host takes no other kind of id.
        messageId: mintAgentSessionOperationId(this.deps.run.now()),
        beforeDelivery: wanted,
        // Nothing in it is the owner speaking now.
        quoted: [everything]
      }
      if (begun) {
        return this.deps.sessions.sendToSession(bot, sessionId, text, fields)
      }
      begun = true
      // On disk before the session exists, so its first launch already has no tools.
      this.deps.records.sessions.begin(sessionId, bot.id)
      this.deps.marked(sessionId)
      return this.deps.sessions.startConversation(bot, {
        text,
        title,
        sessionId,
        run: fields,
        beforeDelivery: wanted,
        actsFor: { actsFor: [...OWNER_ACTS_FOR] }
      })
    }
    return {
      say: async (text) => {
        if (!wanted()) {
          throw new Error('This run was stopped.')
        }
        // A watch follows one turn, and starts before its message so a quick answer still counts.
        const watch = await this.deps.watchTurns()
        const ended = await this.turnEnd(
          sessionId,
          send(text).then((sent) => watch.next(sent))
        ).finally(() => watch.dispose())
        if ('unavailable' in ended) {
          throw new Error("The colleague's answer couldn't be read.")
        }
        if (ended.outcome !== 'success') {
          throw new Error(ended.error ?? "The colleague couldn't finish.")
        }
        return ended.message
      }
    }
  }

  private async turnEnd(sessionId: string, turn: Promise<BotTurnEnd>): Promise<BotTurnEnd> {
    const ended = await awakeClock(this.deps.power).limit(turn, TURN_LIMIT_MS)
    if (ended === 'timed_out') {
      await stopUntilIdle(this.deps.stop, sessionId, turn)
      throw new Error('The colleague took too long to answer.')
    }
    return ended
  }
}
