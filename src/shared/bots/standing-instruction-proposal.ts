// A standing instruction a colleague proposes from chat. It gives no permission: the host keeps it
// until the owner confirms it on the card, which only names it.
import * as z from 'zod'
import type {
  AgentJournalItemBody,
  AgentJournalPlainStatusItem
} from '../agent-session/journal/agent-session-journal-types'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  createStandingTermsFields,
  repeatedStandingId,
  STANDING_PERMISSIONS,
  StandingWatchSchema
} from './standing-instruction'

export const STANDING_CARD_PRESENTATION = 'standing-instruction'

const createDraftFields = () => ({
  id: z.string().min(1).max(80),
  label: z.string().trim().min(1).max(200),
  /** Where it goes, without what only the app can fill in: a tool's definition, a saved key. */
  target: z.looseObject({ via: z.enum(['google', 'connector', 'mcp', 'composio', 'http']) }),
  set: z.record(z.string(), z.unknown()).default({}),
  open: z.array(z.string()).default([])
})

/** What a colleague writes; a misspelled part is refused, never dropped. */
export const StandingDraftSchema = lazyZodSchema(() =>
  z.strictObject({
    name: z.string().trim().min(1).max(80),
    words: z.string().trim().min(1).max(2000),
    watch: StandingWatchSchema,
    reads: z.array(z.strictObject(createDraftFields())).max(20).default([]),
    steps: z
      .array(
        z.strictObject({
          ...createDraftFields(),
          permission: z.enum(STANDING_PERMISSIONS).default('ask'),
          people: z.array(z.string()).optional()
        })
      )
      .max(20)
      .default([])
  })
)
export type StandingDraft = z.infer<typeof StandingDraftSchema>
export type StandingDraftEntry = StandingDraft['reads'][number]

export const StandingTermsSchema = lazyZodSchema(() =>
  z
    .object(createStandingTermsFields())
    .refine((terms) => !repeatedStandingId(terms), 'Two steps share an id.')
)
export type StandingTerms = z.infer<typeof StandingTermsSchema>

export const StandingProposalSchema = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    botId: z.string(),
    /** The chat its card is in. */
    sessionId: z.string(),
    /** The instruction it changes; absent for a new one. */
    changes: z.string().optional(),
    terms: StandingTermsSchema,
    /** `replaced`: a newer card took its place. */
    status: z.enum(['open', 'confirmed', 'declined', 'replaced']),
    /** What it became. */
    instructionId: z.string().optional(),
    createdAt: z.number()
  })
)
export type StandingProposal = z.infer<typeof StandingProposalSchema>

/** What the card reads from the host. */
export type StandingProposalView = {
  proposal: StandingProposal
  /** API addresses that take a key, by the reference it is saved under. */
  keys: { ref: string; host: string; saved?: boolean }[]
  /** The webhook to give the other app, once confirmed. */
  hookId?: string
  /** What this card turned on is gone again. */
  removed?: true
  /** What it changes, or turned on, is paused. */
  paused?: true
}

export const StandingCardRefSchema = lazyZodSchema(() =>
  z.object({
    botId: z.string().min(1).max(200),
    proposalId: z.string().min(1).max(200),
    name: z.string().min(1).max(80)
  })
)
export type StandingCardRef = z.infer<typeof StandingCardRefSchema>

export function standingCardBody(
  ref: StandingCardRef
): AgentJournalPlainStatusItem & { standingInstruction: StandingCardRef } {
  return {
    kind: 'status',
    // What an older app or a chat export shows in the card's place.
    text: `Standing instruction to confirm: ${ref.name}`,
    presentation: STANDING_CARD_PRESENTATION,
    standingInstruction: ref
  }
}

/** The card on a journal item, or null when it carries none or one this build can't read. */
export function standingCardOf(body: AgentJournalItemBody): StandingCardRef | null {
  return 'standingInstruction' in body
    ? (StandingCardRefSchema.safeParse(body.standingInstruction).data ?? null)
    : null
}
