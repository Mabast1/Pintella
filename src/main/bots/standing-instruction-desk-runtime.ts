// The runtime's one desk for standing instructions, and what the owner's page reads.
import { randomUUID } from 'node:crypto'
import { automationHookId } from '../../shared/automation-event-triggers'
import type { Automation } from '../../shared/automations/automation-definition'
import type { Bot } from '../../shared/bot-types'
import type { StandingInstruction, StandingWatch } from '../../shared/bots/standing-instruction'
import type { StandingListView } from '../../shared/bots/standing-instruction-view'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { TRIED_EVENT } from './standing-instruction-actions'
import { StandingDeskRefused, StandingInstructionDesk } from './standing-instruction-desk'
import { standingInstructionsOf } from './standing-instruction-runtime'
import { standingTermsOf } from './standing-instruction-terms'

const RECENT = 100
const desks = new WeakMap<OrcaRuntimeService, StandingInstructionDesk>()

export function standingDeskOf(runtime: OrcaRuntimeService): StandingInstructionDesk {
  const existing = desks.get(runtime)
  if (existing) {
    return existing
  }
  const { targetDeps } = standingInstructionsOf(runtime)
  const desk = new StandingInstructionDesk({
    records: runtime.parts.bots.standing,
    proposals: runtime.parts.bots.standing.proposals,
    automations: {
      automations: () => runtime.parts.commands.automations.listForScope().automations,
      createAutomation: (...args) => runtime.parts.commands.automations.create(...args),
      updateAutomation: (...args) => runtime.parts.commands.automations.update(...args),
      deleteAutomation: (...args) => runtime.parts.commands.automations.delete(...args)
    },
    bot: (botId) => runtime.parts.bots.records.list().find(({ id }) => id === botId) ?? null,
    termsOf: (...args) => standingTermsOf(targetDeps, ...args),
    tryNow: (...args) => tryNow(runtime, ...args),
    now: Date.now
  })
  desks.set(runtime, desk)
  return desk
}

const canTry = (watch: StandingWatch): boolean =>
  watch.kind === 'schedule' || watch.triggers.some(({ source }) => source === 'gmail')

/** A schedule runs as if it were time; an email one takes the newest email that would start it. */
async function tryNow(
  runtime: OrcaRuntimeService,
  bot: Bot,
  { watch }: StandingInstruction,
  automation: Automation
): Promise<void> {
  if (watch.kind === 'schedule') {
    await runtime.parts.commands.automations.runNow(automation.id)
    return
  }
  const {
    googleApi,
    googleRuleTargets,
    isGmailTarget,
    listGoogleAccounts,
    readGoogleDefaultAccount,
    searchGmail
  } = await import('../google/google-standing-calls')
  const accounts = (await listGoogleAccounts()).flatMap((entry) =>
    'record' in entry && entry.record.status === 'connected' ? [entry.record.email] : []
  )
  const target = googleRuleTargets(
    [automation],
    [bot],
    accounts,
    await readGoogleDefaultAccount()
  ).find(isGmailTarget)
  if (!target) {
    throw new StandingDeskRefused(
      canTry(watch)
        ? `Gmail isn't connected for ${bot.name}.`
        : 'It starts when its event happens; there is nothing to try it on yet.'
    )
  }
  const { from, to, subjectContains, label } = target.rule
  const quoted = (value: string) => `"${value.replaceAll('"', '')}"`
  const anyOf = (field: string, values: readonly string[] | undefined) =>
    values?.length ? [`{${values.map((value) => `${field}:${quoted(value)}`).join(' ')}}`] : []
  const query = [
    'in:inbox',
    ...anyOf('from', from),
    ...anyOf('to', to),
    ...(subjectContains ? [`subject:${quoted(subjectContains)}`] : []),
    ...(label ? [`label:${quoted(label)}`] : [])
  ].join(' ')
  const [mail] = (await searchGmail(await googleApi(target.account), { query, limit: 1 })).threads
  if (!mail) {
    throw new StandingDeskRefused('No email in your inbox matches it yet.')
  }
  await runtime.parts.commands.automations.runForEvent(automation.id, {
    triggerId: target.rule.id,
    source: 'gmail',
    event: 'new_email',
    key: `${TRIED_EVENT}${randomUUID()}`,
    occurredAt: Date.now(),
    actor: mail.from,
    place: `Gmail (${target.account})`,
    text: [`Subject: ${mail.subject || '(no subject)'}`, mail.snippet].filter(Boolean).join('\n'),
    google: { account: target.account, ref: mail.ref }
  })
}

export function standingListOf(runtime: OrcaRuntimeService, botId: string): StandingListView {
  const { store, log } = runtime.parts.bots.standing
  const desk = standingDeskOf(runtime)
  const instructions = store.list(botId)
  const mine = new Set(instructions.map(({ id }) => id))
  return {
    paused: store.paused(),
    readable: store.readable(),
    instructions: instructions.map((instruction) => {
      const watcher = desk.watcher(instruction)
      const hookId = watcher ? automationHookId(watcher) : null
      const [run] = log.runs(instruction.id, 1)
      return {
        ...instruction,
        canTry: canTry(instruction.watch),
        ...(hookId ? { hookId } : {}),
        ...(run ? { lastRun: { at: run.at, ...(run.summary ? { error: run.summary } : {}) } } : {})
      }
    }),
    waiting: log.waiting().filter(({ instructionId }) => mine.has(instructionId)),
    news: log.unseen().filter(({ instructionId }) => mine.has(instructionId)),
    recent: log.recent(mine, RECENT)
  }
}
