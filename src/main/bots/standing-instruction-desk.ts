// What an owner does with standing instructions: confirm a card, change, pause, remove, try. Only a
// person's own window or phone reaches these; a colleague can propose and pause.
import { randomUUID } from 'node:crypto'
import type { Automation } from '../../shared/automations/automation-definition'
import type { Bot } from '../../shared/bot-types'
import { lookAroundSupported } from '../../shared/bots/look-around/bot-look-around'
import {
  fitsInHeader,
  STANDING_LIMITS,
  type StandingInstruction,
  type StandingStep
} from '../../shared/bots/standing-instruction'
import {
  type StandingDraft,
  type StandingProposal,
  type StandingProposalView,
  type StandingTerms,
  StandingTermsSchema
} from '../../shared/bots/standing-instruction-proposal'
import {
  changeStandingAutomation,
  createStandingAutomation,
  type StandingAutomationRuntime,
  syncStandingAutomations
} from './standing-instruction-automations'
import type { StandingInstructionProposals } from './standing-instruction-proposals'
import type { StandingInstructionRecords } from './standing-instruction-records'
import { keysOf } from './standing-instruction-terms'

export class StandingDeskRefused extends Error {}

/** The parts of a card its owner may set themselves. */
export type StandingStepChoice = Pick<StandingStep, 'id' | 'permission' | 'people'>

export type StandingDeskDeps = {
  records: Pick<StandingInstructionRecords, 'store' | 'secrets'>
  proposals: StandingInstructionProposals
  automations: StandingAutomationRuntime
  bot: (botId: string) => Bot | null
  termsOf: (
    bot: Bot,
    draft: StandingDraft,
    before: StandingInstruction | undefined
  ) => Promise<StandingTerms>
  tryNow: (bot: Bot, instruction: StandingInstruction, automation: Automation) => Promise<void>
  now: () => number
}

const GONE = 'This standing instruction was removed.'

export class StandingInstructionDesk {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: StandingDeskDeps) {}

  /** One change at a time: a record and its watcher are two writes. */
  private inOrder<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.catch(() => {}).then(work)
    this.queue = result
    return result
  }

  private bot(botId: string): Bot {
    const bot = this.deps.bot(botId)
    if (!bot) {
      throw new StandingDeskRefused('That colleague is gone.')
    }
    if (!lookAroundSupported(bot.agent)) {
      throw new StandingDeskRefused(
        'Standing instructions need a colleague that runs on Claude or Codex.'
      )
    }
    return bot
  }

  private instruction(id: string): StandingInstruction {
    const instruction = this.deps.records.store.get(id)
    if (!instruction) {
      throw new StandingDeskRefused(GONE)
    }
    return instruction
  }

  async propose(
    botId: string,
    sessionId: string,
    draft: StandingDraft,
    changes?: string
  ): Promise<StandingProposal> {
    const { store } = this.deps.records
    const bot = this.bot(botId)
    const before = changes ? this.instruction(changes) : undefined
    if (before && before.botId !== botId) {
      throw new StandingDeskRefused(GONE)
    }
    if (!before && store.list(botId).length >= STANDING_LIMITS.perBot) {
      throw new StandingDeskRefused(
        `A colleague can have ${STANDING_LIMITS.perBot} standing instructions.`
      )
    }
    const terms = await this.deps.termsOf(bot, draft, before)
    return this.deps.proposals.add({
      botId,
      sessionId,
      terms,
      ...(changes ? { changes } : {}),
      createdAt: this.deps.now()
    })
  }

  private open(id: string): StandingProposal {
    const proposal = this.deps.proposals.get(id)
    if (proposal?.status !== 'open') {
      throw new StandingDeskRefused(
        proposal?.status === 'confirmed'
          ? 'You confirmed this already.'
          : 'This card is no longer current. Ask for a new one.'
      )
    }
    return proposal
  }

  decline(id: string): void {
    this.open(id)
    this.deps.proposals.close(id, 'declined')
  }

  /** The keys a card takes: those it still needs, and those it has, which its owner may replace. */
  async keysToType(terms: StandingTerms): Promise<StandingProposalView['keys']> {
    const keys = keysOf(terms)
    const saved = await this.deps.records.secrets.has(keys.map(({ ref }) => ref))
    return keys.map((key) => (saved.has(key.ref) ? { ...key, saved: true } : key))
  }

  confirm(
    id: string,
    choices: readonly StandingStepChoice[],
    keys: Readonly<Record<string, string>>
  ): Promise<StandingInstruction> {
    return this.inOrder(async () => {
      const proposal = this.open(id)
      const bot = this.bot(proposal.botId)
      const terms = withChoices(proposal.terms, choices)
      const typed = (await this.keysToType(terms)).map((entry) => ({
        ...entry,
        key: Object.hasOwn(keys, entry.ref) ? keys[entry.ref].trim() : ''
      }))
      for (const { host, saved, key } of typed) {
        if (!key && !saved) {
          throw new StandingDeskRefused(`Add the key for ${host}.`)
        }
        if (!fitsInHeader(key)) {
          throw new StandingDeskRefused(`That isn't a key for ${host}. Copy it again.`)
        }
      }
      for (const { ref, key } of typed) {
        if (key) {
          await this.deps.records.secrets.save(ref, key)
        }
      }
      const confirmed = proposal.changes
        ? await this.change(this.instruction(proposal.changes), terms)
        : await this.create(bot, terms)
      this.deps.proposals.close(id, 'confirmed', confirmed.id)
      await this.forgetUnusedKeys()
      return confirmed
    })
  }

  private async create(bot: Bot, terms: StandingTerms): Promise<StandingInstruction> {
    const { store } = this.deps.records
    const id = randomUUID()
    store.add({
      ...terms,
      id,
      botId: bot.id,
      revision: 1,
      enabled: true,
      automationId: null,
      confirmedAt: this.deps.now(),
      trialLeft: STANDING_LIMITS.trialActions
    })
    try {
      const watcher = await createStandingAutomation(this.deps.automations, bot, { ...terms, id })
      store.linkAutomation(id, watcher.id)
    } catch (error) {
      store.remove(id)
      throw error
    }
    await this.sync()
    return this.instruction(id)
  }

  private async change(
    before: StandingInstruction,
    terms: StandingTerms
  ): Promise<StandingInstruction> {
    if (before.automationId) {
      await changeStandingAutomation(
        this.deps.automations,
        before.automationId,
        before.watch,
        terms
      )
    }
    const changed = this.deps.records.store.update(before.id, before.revision, (entry) => ({
      ...entry,
      ...terms,
      confirmedAt: this.deps.now(),
      // New terms, so its first actions ask again.
      trialLeft: STANDING_LIMITS.trialActions
    }))
    if (!changed) {
      throw new StandingDeskRefused('It changed meanwhile. Look at it again.')
    }
    await this.sync()
    return this.instruction(before.id)
  }

  /** From the colleague's page: how much a step may do alone, and for whom. */
  choose(id: string, choices: readonly StandingStepChoice[]): Promise<StandingInstruction> {
    return this.inOrder(async () => {
      const before = this.instruction(id)
      const { steps } = withChoices(before, choices)
      const changed = this.deps.records.store.update(id, before.revision, (entry) => ({
        ...entry,
        steps
      }))
      return changed ?? this.instruction(id)
    })
  }

  setEnabled(id: string, enabled: boolean): Promise<void> {
    return this.inOrder(async () => {
      const before = this.instruction(id)
      if (before.enabled !== enabled) {
        this.deps.records.store.update(id, before.revision, (entry) => ({ ...entry, enabled }))
      }
      await this.sync()
    })
  }

  setAllPaused(paused: boolean): Promise<void> {
    return this.inOrder(async () => {
      this.deps.records.store.setPaused(paused)
      await this.sync()
    })
  }

  remove(id: string): Promise<void> {
    return this.inOrder(async () => {
      this.instruction(id)
      this.deps.records.store.remove(id)
      await this.sync()
      await this.forgetUnusedKeys()
    })
  }

  async tryNow(id: string): Promise<void> {
    const instruction = this.instruction(id)
    if (this.deps.records.store.paused() || !instruction.enabled) {
      throw new StandingDeskRefused('Turn it on first.')
    }
    const watcher = this.watcher(instruction)
    if (!watcher) {
      throw new StandingDeskRefused('Its watcher is gone. Remove it and set it up again.')
    }
    await this.deps.tryNow(this.bot(instruction.botId), instruction, watcher)
  }

  watcher({ automationId }: StandingInstruction): Automation | null {
    return this.deps.automations.automations().find(({ id }) => id === automationId) ?? null
  }

  /** At startup: finishes or undoes what a crash cut between a record and its watcher. */
  reconcile(): Promise<void> {
    return this.inOrder(async () => {
      for (const instruction of this.deps.records.store.all()) {
        const bot = this.deps.bot(instruction.botId)
        if (bot && !this.watcher(instruction)) {
          const watcher = await createStandingAutomation(this.deps.automations, bot, instruction)
          this.deps.records.store.linkAutomation(instruction.id, watcher.id)
        }
      }
      await this.sync()
    })
  }

  private sync(): Promise<void> {
    return syncStandingAutomations(this.deps.automations, this.deps.records.store)
  }

  private forgetUnusedKeys(): Promise<void> {
    const { store, secrets } = this.deps.records
    return secrets.keepOnly(
      new Set(store.all().flatMap((entry) => keysOf(entry).map((k) => k.ref)))
    )
  }
}

function withChoices(terms: StandingTerms, choices: readonly StandingStepChoice[]): StandingTerms {
  const chosen = StandingTermsSchema.safeParse({
    ...terms,
    steps: terms.steps.map(({ people, ...step }) => {
      const choice = choices.find(({ id }) => id === step.id)
      const named = choice ? choice.people : people
      return {
        ...step,
        ...(choice ? { permission: choice.permission } : {}),
        ...(named?.length ? { people: named } : {})
      }
    })
  })
  if (!chosen.success) {
    throw new StandingDeskRefused(chosen.error.issues[0].message)
  }
  return chosen.data
}
