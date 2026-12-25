// What an Always on review may list on top of a look's own rules: findings need proof, and ideas
// are capped per day so the list stays worth reading.
import { startOfLocalDay } from '../../shared/automations/scheduling/automation-cron-occurrence'
import { ALWAYS_ON_LIMITS } from '../../shared/bots/bot-always-on'
import { insightList } from '../../shared/bots/bot-insight'
import { suggestionKey, suggestionTitleKey } from '../../shared/bots/look-around/bot-look-around'
import type { BotLookState, SuggestInput } from './look-around/bot-look-around-state'

export type BotAlwaysOnState = {
  /** The expert brief the bot wrote for itself. */
  brief?: string
  /** The owner edited the brief: a review keeps their wording and only adds to it. */
  briefByOwner?: true
  /** The project as its last finished review saw it. */
  fingerprint?: string
  /** A scheduled slot passed over because nothing had changed. */
  skippedSlot?: number
  /** The newest run that was given a review's prompt: it lists insights and replaces nothing. */
  reviewSession?: string
  /** What the next unscheduled run is: one a change started, or a full review a quick check asked for. */
  pending?: 'change' | 'full'
  /** What the last review said to its owner instead of staying quiet, such as why it could not read. */
  note?: string
}

export const INSIGHT_REFUSALS = {
  proof:
    'A finding needs --proof: where it is and how you showed it is true. Without proof, list it as a question or a risk.',
  ideas: `You already listed ${ALWAYS_ON_LIMITS.ideasPerDay} ideas and open questions today. Stop listing those; proven findings are still welcome.`,
  open: `Their list already holds ${ALWAYS_ON_LIMITS.openCards} open items. Stop here until they act on some.`,
  kind: 'This is an Always on review: give every insight a --kind (finding, question, risk or idea).',
  listed:
    'That one is already listed and stays there. Do not list it again; close it only if it is no longer true.',
  notListed: 'No open insight has that title. Copy the title exactly from the list you were given.'
} as const

/** Why this insight is refused, or null. A suggestion with no kind is a plain look's and passes,
 *  except in a review, where leaving the kind out would step around the limits. */
export function insightRefusal(
  state: BotLookState,
  input: SuggestInput,
  now: number,
  review = false
): string | null {
  if (!input.kind) {
    return review ? INSIGHT_REFUSALS.kind : null
  }
  const key = suggestionKey(input)
  const again = state.suggestions.some(
    (entry) => entry.status === 'open' && suggestionKey(entry) === key
  )
  // An open insight stays listed by itself, so a repeat must not use up the review's few slots.
  if (review && again) {
    return INSIGHT_REFUSALS.listed
  }
  if (input.kind === 'finding') {
    if (!input.proof?.trim()) {
      return INSIGHT_REFUSALS.proof
    }
  } else if (!again) {
    const today = startOfLocalDay(now)
    const listed = state.suggestions.filter(
      (entry) =>
        entry.kind !== undefined && insightList(entry.kind) === 'ideas' && entry.createdAt >= today
    ).length
    if (listed >= ALWAYS_ON_LIMITS.ideasPerDay) {
      return INSIGHT_REFUSALS.ideas
    }
  }
  const open = state.suggestions.filter((entry) => entry.status === 'open').length
  return !again && open >= ALWAYS_ON_LIMITS.openCards ? INSIGHT_REFUSALS.open : null
}

export function withAlwaysOn(state: BotLookState, patch: BotAlwaysOnState): BotLookState {
  return { ...state, alwaysOn: { ...state.alwaysOn, ...patch } }
}

/** The owner's own wording of the brief; empty text resets it, and the next review writes one. */
export function withOwnerBrief(state: BotLookState, text: string): BotLookState {
  const { brief: _brief, briefByOwner: _owner, ...rest } = state.alwaysOn ?? {}
  const brief = text.replace(/\s+/g, ' ').trim().slice(0, ALWAYS_ON_LIMITS.brief)
  return { ...state, alwaysOn: brief ? { ...rest, brief, briefByOwner: true } : rest }
}

/** Background runs started today, on the host's clock; reviews stop at the day's budget. */
export function reviewBudgetSpent(state: BotLookState, now: number): boolean {
  const today = startOfLocalDay(now)
  return state.runs.filter((run) => run.startedAt >= today).length >= ALWAYS_ON_LIMITS.reviewsPerDay
}

/** A scheduled slot that was passed over because the project had not changed. */
export function reviewSlotSkipped(state: BotLookState, slot: number | null): boolean {
  return slot !== null && (state.alwaysOn?.skippedSlot ?? -1) >= slot
}

/** A review closes an insight that is no longer true (fixed, or it was wrong). Null: none open. */
export function closeInsight(state: BotLookState, title: string, now: number): BotLookState | null {
  const key = suggestionTitleKey(title)
  const target = state.suggestions.find(
    (entry) => entry.status === 'open' && suggestionTitleKey(entry.title) === key
  )
  return target
    ? {
        ...state,
        suggestions: state.suggestions.map((entry) =>
          entry === target ? { ...entry, status: 'replaced' as const, resolvedAt: now } : entry
        )
      }
    : null
}
