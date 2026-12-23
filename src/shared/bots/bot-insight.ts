// Insights: what an Always on review lists. A plain look's suggestion carries none of these fields.

/** What an insight is. A finding is proven; the rest are things worth thinking about. */
export const INSIGHT_KINDS = ['finding', 'question', 'risk', 'idea'] as const
export type InsightKind = (typeof INSIGHT_KINDS)[number]

export const INSIGHT_CONFIDENCE = ['high', 'medium', 'low'] as const
export type InsightConfidence = (typeof INSIGHT_CONFIDENCE)[number]

/** The owner's thumbs on an insight. */
export const INSIGHT_RATINGS = ['up', 'down'] as const
export type InsightRating = (typeof INSIGHT_RATINGS)[number]

/** Why the owner dismissed an insight, when they say. */
export const INSIGHT_DISMISS_REASONS = ['wrong', 'known', 'notRelevant'] as const
export type InsightDismissReason = (typeof INSIGHT_DISMISS_REASONS)[number]

/** The two lists the owner sees. */
export type InsightList = 'findings' | 'ideas'

export function insightList(kind: InsightKind): InsightList {
  return kind === 'finding' ? 'findings' : 'ideas'
}

/** The extra fields an Always on review puts on a suggestion; all absent on a plain look's. */
export type InsightFields = {
  kind?: InsightKind
  confidence?: InsightConfidence
  /** Where and how it was shown to be true: the place, the failing input, the quoted source. */
  proof?: string
  /** Set by the owner, never by a review. */
  rating?: InsightRating
  /** Set by the owner after Dismiss, never by a review. */
  dismissReason?: InsightDismissReason
}

/** Only the insight fields that are set, so a plain suggestion's record gains nothing. */
export function insightFields(from: InsightFields): InsightFields {
  return {
    ...(from.kind ? { kind: from.kind } : {}),
    ...(from.confidence ? { confidence: from.confidence } : {}),
    ...(from.proof ? { proof: from.proof } : {}),
    ...(from.rating ? { rating: from.rating } : {}),
    ...(from.dismissReason ? { dismissReason: from.dismissReason } : {})
  }
}

/** An open insight stays listed two weeks; a plain suggestion only as long as a look keeps it. */
const INSIGHT_OPEN_FOR_MS = 14 * 24 * 60 * 60 * 1000

export function staysOpen(
  entry: { kind?: InsightKind; createdAt: number },
  now: number,
  plainForMs: number
): boolean {
  return now - entry.createdAt <= (entry.kind ? INSIGHT_OPEN_FOR_MS : plainForMs)
}
