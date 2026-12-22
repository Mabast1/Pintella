// What an Always on review may list on top of a look's own rules: findings need proof, and ideas
// are capped per day so the list stays worth reading.
import { startOfLocalDay } from '../../shared/automations/scheduling/automation-cron-occurrence'
import { ALWAYS_ON_LIMITS } from '../../shared/bots/bot-always-on'
import { insightList } from '../../shared/bots/bot-insight'
import { suggestionKey } from '../../shared/bots/bot-look-around'
import type { BotLookState, SuggestInput } from './bot-look-around-state'

export type BotAlwaysOnState = {
  /** The expert brief the bot wrote for itself. */
  brief?: string
  /** The project as its last finished review saw it. */
  fingerprint?: string
  /** A scheduled slot passed over because nothing had changed. */
  skippedSlot?: number
}

export const INSIGHT_REFUSALS = {
  proof:
    'A finding needs --proof: where it is and how you showed it is true. Without proof, list it as a question or a risk.',
  ideas: `You already listed ${ALWAYS_ON_LIMITS.ideasPerDay} ideas and open questions today. Stop listing those; proven findings are still welcome.`,
  open: `Their list already holds ${ALWAYS_ON_LIMITS.openCards} open insights. Stop here until they act on some.`
} as const

/** Why this insight is refused, or null; a suggestion with no kind is a plain look's and passes. */
export function insightRefusal(
  state: BotLookState,
  input: SuggestInput,
  now: number
): string | null {
  if (!input.kind) {
    return null
  }
  const key = suggestionKey(input)
  const again = state.suggestions.some(
    (entry) => entry.status === 'open' && suggestionKey(entry) === key
  )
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

/** A scheduled slot that was passed over because the project had not changed. */
export function reviewSlotSkipped(state: BotLookState, slot: number | null): boolean {
  return slot !== null && (state.alwaysOn?.skippedSlot ?? -1) >= slot
}
