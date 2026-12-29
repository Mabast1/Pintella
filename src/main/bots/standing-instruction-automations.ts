// The automation that watches for each standing instruction. It is the app's own: hidden from every
// automation list and changed only with its instruction, so nobody can point it somewhere else.
import { isDeepStrictEqual } from 'node:util'
import {
  type AutomationEventTrigger,
  automationWebhookTrigger,
  EVENT_ONLY_SCHEDULE,
  isWebhookTrigger
} from '../../shared/automation-event-triggers'
import type { Automation } from '../../shared/automations/automation-definition'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import type { AutomationListResult } from '../../shared/automations/ownership/automation-list-scope'
import type { Bot } from '../../shared/bot-types'
import type { StandingInstruction, StandingWatch } from '../../shared/bots/standing-instruction'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'

/** What was missed while the app was closed still runs once, up to a week later. */
const CATCH_UP_MINUTES = 7 * 24 * 60
// All an app too old to know standing instructions would ever do with one.
const HARMLESS_PROMPT = 'This standing instruction needs a newer version of the app. Do nothing.'

export const STANDING_AUTOMATION_REFUSAL =
  "That belongs to a standing instruction. Change it on the colleague's page, or ask the colleague."

type Hideable = Pick<Automation, 'standingInstructionId'>

export const isStandingAutomation = (automation: Hideable): boolean =>
  automation.standingInstructionId !== undefined

/** Another person's copy of a colleague never starts with standing permissions. */
export const notStanding = (automation: Hideable): boolean => !isStandingAutomation(automation)

export function assertNotStandingAutomation(automation: Hideable): void {
  if (isStandingAutomation(automation)) {
    throw new Error(STANDING_AUTOMATION_REFUSAL)
  }
}

export function withoutStandingAutomations(listed: AutomationListResult): AutomationListResult {
  const hidden = new Set(listed.automations.filter(isStandingAutomation).map(({ id }) => id))
  return hidden.size === 0
    ? listed
    : {
        ...listed,
        automations: listed.automations.filter(({ id }) => !hidden.has(id)),
        items: listed.items.filter(({ automationId }) => !hidden.has(automationId))
      }
}

/** Runs of every automation but these; asking for one automation's runs by its id still works. */
export function withoutStandingRuns<Run extends Pick<AutomationRun, 'automationId'>>(
  runs: readonly Run[],
  automations: readonly (Hideable & Pick<Automation, 'id'>)[]
): readonly Run[] {
  const hidden = new Set(automations.filter(isStandingAutomation).map(({ id }) => id))
  return hidden.size === 0 ? runs : runs.filter(({ automationId }) => !hidden.has(automationId))
}

type AutomationCommands = OrcaRuntimeService['parts']['commands']['automations']

export type StandingAutomationRuntime = {
  automations: () => readonly Automation[]
  createAutomation: AutomationCommands['create']
  updateAutomation: AutomationCommands['update']
  deleteAutomation: AutomationCommands['delete']
}

const startOf = (watch: StandingWatch) =>
  watch.kind === 'schedule'
    ? { rrule: watch.rrule, dtstart: watch.dtstart, timezone: watch.timezone, on: [] }
    : { ...EVENT_ONLY_SCHEDULE, on: watch.triggers }

/** Makes the watcher, switched off: nothing may run before its instruction is on disk. */
export async function createStandingAutomation(
  runtime: StandingAutomationRuntime,
  bot: Pick<Bot, 'id' | 'agent'>,
  instruction: Pick<StandingInstruction, 'id' | 'name' | 'watch'>
): Promise<Automation> {
  const { on, ...schedule } = startOf(instruction.watch)
  return runtime.createAutomation({
    name: instruction.name,
    prompt: HARMLESS_PROMPT,
    agentId: bot.agent,
    bot: { botId: bot.id, runsIn: 'new', resultsTo: 'none' },
    standingInstructionId: instruction.id,
    enabled: false,
    missedRunGraceMinutes: CATCH_UP_MINUTES,
    ...schedule,
    ...(on.length > 0 ? { on } : {})
  })
}

/** Keeps the webhook's address across a change of its filters. */
function keepingWebhook(on: AutomationEventTrigger[], current: Automation) {
  const hook = automationWebhookTrigger(current)
  return on.map((trigger) =>
    hook && isWebhookTrigger(trigger) ? { ...trigger, id: hook.id, rev: hook.rev } : trigger
  )
}

/** Points the watcher at what its owner confirmed now. `before` is what it watches already. */
export async function changeStandingAutomation(
  runtime: StandingAutomationRuntime,
  automationId: string,
  before: StandingWatch,
  { name, watch }: Pick<StandingInstruction, 'name' | 'watch'>
): Promise<void> {
  const current = runtime.automations().find(({ id }) => id === automationId)
  if (!current) {
    throw new Error('Its watcher is gone. Remove this instruction and set it up again.')
  }
  const { on, ...schedule } = startOf(watch)
  await runtime.updateAutomation(automationId, {
    name,
    ...(isDeepStrictEqual(before, watch) ? {} : { ...schedule, on: keepingWebhook(on, current) })
  })
}

/** Switches each watcher on or off with its instruction, and removes one left without any. */
export async function syncStandingAutomations(
  runtime: StandingAutomationRuntime,
  store: {
    readable(): boolean
    paused(): boolean
    get(id: string): StandingInstruction | null
  }
): Promise<void> {
  // Unreadable is not empty: what watches now must still be there once the file can be read.
  if (!store.readable()) {
    return
  }
  for (const automation of runtime.automations().filter(isStandingAutomation)) {
    const instruction = store.get(automation.standingInstructionId ?? '')
    if (!instruction || instruction.automationId !== automation.id) {
      await runtime.deleteAutomation(automation.id)
      continue
    }
    const enabled = instruction.enabled && !store.paused()
    if (automation.enabled !== enabled) {
      await runtime.updateAutomation(automation.id, { enabled })
    }
  }
}
