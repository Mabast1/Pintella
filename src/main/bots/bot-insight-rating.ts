// The owner's thumbs on insights: kept on the insight, and told to the next review so it lists
// more of what helped and less of what did not.
import {
  staysOpen,
  type InsightDismissReason,
  type InsightRating
} from '../../shared/bots/bot-insight'
import {
  lookHistory,
  OPEN_FOR_MS,
  type BotLookState,
  type LookHistoryEntry
} from './look-around/bot-look-around-state'

const RATED_FOR_MS = 30 * 24 * 60 * 60 * 1000
const MAX_RATED = 20

/** Sets or clears the rating of an insight, whatever became of it; null when it is not one. */
export function rateInsight(
  state: BotLookState,
  id: string,
  rating: InsightRating | null
): BotLookState | null {
  const target = state.suggestions.find((entry) => entry.id === id && entry.kind !== undefined)
  if (!target) {
    return null
  }
  const { rating: _was, ...rest } = target
  const rated = rating ? { ...rest, rating } : rest
  return {
    ...state,
    suggestions: state.suggestions.map((entry) => (entry === target ? rated : entry))
  }
}

/** Notes why a dismissed insight was dismissed; null when it is not a dismissed insight. */
export function noteDismissReason(
  state: BotLookState,
  id: string,
  reason: InsightDismissReason
): BotLookState | null {
  const target = state.suggestions.find(
    (entry) => entry.id === id && entry.kind !== undefined && entry.status === 'dismissed'
  )
  return target
    ? {
        ...state,
        suggestions: state.suggestions.map((entry) =>
          entry === target ? { ...entry, dismissReason: reason } : entry
        )
      }
    : null
}

export type ReviewHistory = ReturnType<typeof lookHistory> & {
  rated: { helpful: LookHistoryEntry[]; notHelpful: LookHistoryEntry[] }
  /** Dismissed insights the owner gave a reason for, by reason. */
  dismissedFor: Record<InsightDismissReason, LookHistoryEntry[]>
}

/** A look's history, with every insight still open (they outlive a plain suggestion) and the ratings. */
export function reviewHistory(state: BotLookState, now: number): ReviewHistory {
  const entry = ({ title, link }: { title: string; link?: string }): LookHistoryEntry =>
    link ? { title, link } : { title }
  const rated = (rating: InsightRating): LookHistoryEntry[] =>
    state.suggestions
      .filter((item) => item.rating === rating && now - item.createdAt <= RATED_FOR_MS)
      .slice(-MAX_RATED)
      .map(entry)
  const dismissedFor = (reason: InsightDismissReason): LookHistoryEntry[] =>
    state.suggestions
      .filter((item) => item.dismissReason === reason && now - item.createdAt <= RATED_FOR_MS)
      .slice(-MAX_RATED)
      .map(entry)
  return {
    ...lookHistory(state, now),
    open: state.suggestions
      .filter((item) => item.status === 'open' && staysOpen(item, now, OPEN_FOR_MS))
      .map(entry),
    rated: { helpful: rated('up'), notHelpful: rated('down') },
    dismissedFor: {
      wrong: dismissedFor('wrong'),
      known: dismissedFor('known'),
      notRelevant: dismissedFor('notRelevant')
    }
  }
}
