// Insights: what an Always on review lists. A plain look's suggestion carries none of these fields.

/** What an insight is. A finding is proven; the rest are things worth thinking about. */
export const INSIGHT_KINDS = ['finding', 'question', 'risk', 'idea'] as const
export type InsightKind = (typeof INSIGHT_KINDS)[number]

export const INSIGHT_CONFIDENCE = ['high', 'medium', 'low'] as const
export type InsightConfidence = (typeof INSIGHT_CONFIDENCE)[number]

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
}

/** Only the insight fields that are set, so a plain suggestion's record gains nothing. */
export function insightFields(from: InsightFields): InsightFields {
  return {
    ...(from.kind ? { kind: from.kind } : {}),
    ...(from.confidence ? { confidence: from.confidence } : {}),
    ...(from.proof ? { proof: from.proof } : {})
  }
}
