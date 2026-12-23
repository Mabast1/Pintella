// Starts a standing instruction's run for its automation: one at a time for each colleague, in a
// conversation of its own that has no tools.
import { randomUUID } from 'node:crypto'
import type { Automation } from '../../shared/automations/automation-definition'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import type { Bot } from '../../shared/bot-types'
import { OWNER_ACTS_FOR } from '../../shared/bots/bot-acts-for'
import { lookAroundSupported } from '../../shared/bots/bot-look-around'
import { STANDING_LIMITS, type StandingInstruction } from '../../shared/bots/standing-instruction'
import type { BotAutomationSessions } from '../automations/bot-automation-launch'
import type {
  AutomationBotLauncher,
  AutomationLaunch
} from '../automations/launch/automation-launch'
import { awakeClock, type BackgroundRunPower, stopUntilIdle } from './bot-background-run'
import type { BotRunCompletion } from './bot-run-results'
import type { BotRunSend, BotTurnWatch } from './bot-run-turn-watch'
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
    before: { failed: boolean }
  ) => void
}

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
    const instruction = this.runnable(automation, target.bot)
    return {
      sessionKind: 'chat',
      workspaceId: target.workspaceId,
      workspaceDisplayName: target.bot.name,
      terminalSessionId: null,
      chatSessionId: sessionId,
      completion: this.complete(
        { automation, run, bot: target.bot },
        instruction,
        sessionId,
        gate.open
      )
    }
  }

  /** A run the app was closed in the middle of, from its start. */
  async resume({ signal, ...work }: Work & { signal: AbortSignal }): Promise<BotRunCompletion> {
    const instruction = this.runnable(work.automation, work.bot)
    return this.complete(work, instruction, randomUUID(), () => !signal.aborted)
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
    { run, bot }: Work,
    instruction: StandingInstruction,
    sessionId: string,
    wanted: () => boolean
  ): Promise<BotRunCompletion> {
    const before = this.lanes.get(bot.id) ?? Promise.resolve()
    const work = before
      .catch(() => {})
      .then(() => this.run(bot, instruction, run, sessionId, wanted))
    this.lanes.set(bot.id, work)
    try {
      const end = await work
      return end.ok
        ? { status: 'completed', outputSnapshot: null }
        : { status: 'dispatch_failed', error: end.error ?? null }
    } finally {
      if (this.lanes.get(bot.id) === work) {
        this.lanes.delete(bot.id)
      }
    }
  }

  private async run(
    bot: Bot,
    instruction: StandingInstruction,
    { id, title, event }: AutomationRun,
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
      this.deps.ended(bot, instruction, end, { failed })
      return end
    }
    const nothing = { done: 0, waiting: 0, told: 0, failed: 0 }
    if (ends.filter(({ at }) => at >= since).length >= STANDING_LIMITS.runsPerDay) {
      const error = `It already ran ${STANDING_LIMITS.runsPerDay} times in a day.`
      if (ends[0]?.summary !== error) {
        log.append({
          at: this.deps.run.now(),
          instructionId: instruction.id,
          revision: instruction.revision,
          runId: id,
          key: `run:${id}`,
          label: 'Run',
          by: 'colleague',
          result: 'ended',
          summary: error
        })
      }
      return finish({ ok: false, counts: nothing, error })
    }
    const turns = await this.deps.watchTurns()
    const conversation = this.conversation(bot, title, sessionId, turns, wanted)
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
        { bot, instruction, runId: id, event },
        conversation
      )
      return finish(end)
    } finally {
      turns.dispose()
      void this.deps.sessions.release(sessionId)
    }
  }

  private conversation(
    bot: Bot,
    title: string,
    sessionId: string,
    turns: BotTurnWatch,
    wanted: () => boolean
  ): StandingConversation {
    let begun = false
    const send = (text: string): Promise<BotRunSend> => {
      const everything: [number, number] = [0, text.length]
      const fields = {
        messageId: randomUUID(),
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
        const turn = send(text).then((sent) => turns.next(sent))
        const ended = await awakeClock(this.deps.power).limit(turn, TURN_LIMIT_MS)
        if (ended === 'timed_out') {
          await stopUntilIdle(this.deps.stop, sessionId, turn)
          throw new Error('The colleague took too long to answer.')
        }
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
}
