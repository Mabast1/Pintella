import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  LOOK_AROUND_EVERY_CHOICES,
  LOOK_AROUND_FOCUS_MAX_LENGTH,
  SUGGESTION_LIMITS
} from '../bots/look-around/bot-look-around'
import { ALWAYS_ON_DAYS, ALWAYS_ON_LIMITS } from '../bots/bot-always-on'
import { INSIGHT_CONFIDENCE, INSIGHT_DISMISS_REASONS, INSIGHT_KINDS } from '../bots/bot-insight'
import { OFFER_SOURCES } from '../bots/connectors/bot-connector-offer'
import { OptionalString, requiredString } from './rpc-param-primitives'

const text = (max: number, missing: string) => z.string().trim().min(1, missing).max(max)

/** One next step a look-around run suggests. */
export const BotSuggestion = lazyZodSchema(() =>
  z.object({
    title: text(SUGGESTION_LIMITS.title, 'Missing title'),
    why: text(SUGGESTION_LIMITS.why, 'Missing why'),
    ask: text(SUGGESTION_LIMITS.ask, 'Missing ask'),
    link: z
      .string()
      .trim()
      .max(2048)
      .refine((value) => /^https?:\/\//i.test(value), 'The link must be an http(s) URL')
      .optional(),
    /** From an Always on review; absent on a plain look's suggestion. */
    kind: z.enum(INSIGHT_KINDS).optional(),
    confidence: z.enum(INSIGHT_CONFIDENCE).optional(),
    proof: z.string().trim().min(1).max(ALWAYS_ON_LIMITS.proof).optional()
  })
)

/** `orca bot insight close`, from an Always on review: an open insight is no longer true. */
export const BotInsightClose = lazyZodSchema(() =>
  z.object({
    callerSessionId: requiredString('Run this from an Always on review.'),
    title: requiredString('Missing title')
  })
)

/** `orca bot review full`, from a quick check: the change deserves a full review. */
export const BotReviewFull = lazyZodSchema(() =>
  z.object({ callerSessionId: requiredString('Run this from an Always on review.') })
)

/** `orca bot brief`, from an Always on review: the bot saves the expert brief it reviews by. */
export const BotBriefSet = lazyZodSchema(() =>
  z.object({
    callerSessionId: requiredString('Run this from an Always on review.'),
    text: text(ALWAYS_ON_LIMITS.brief, 'Missing text')
  })
)

/** `orca bot suggest`, from a look-around run: the host knows the run by its chat. */
export const BotSuggest = lazyZodSchema(() =>
  BotSuggestion.extend({ callerSessionId: requiredString('Run this from a look-around run.') })
)

/** Start or Dismiss one Up next suggestion. */
export const BotSuggestionAct = lazyZodSchema(() =>
  z.object({
    botId: requiredString('Missing bot id'),
    suggestionId: requiredString('Missing suggestion id')
  })
)

/** The owner's thumbs on one insight; none takes it back. */
export const BotInsightRate = lazyZodSchema(() =>
  z.object({
    botId: requiredString('Missing bot id'),
    suggestionId: requiredString('Missing suggestion id'),
    rating: z.enum(['up', 'down', 'none'])
  })
)

/** The owner's own wording of a bot's expert brief; empty text resets it. */
export const BotOwnerBriefSet = lazyZodSchema(() =>
  z.object({ botId: requiredString('Missing bot id'), text: z.string().max(4000) })
)

/** Why the owner dismissed an insight, said after Dismiss. */
export const BotInsightDismissReason = lazyZodSchema(() =>
  z.object({
    botId: requiredString('Missing bot id'),
    suggestionId: requiredString('Missing suggestion id'),
    reason: z.enum(INSIGHT_DISMISS_REASONS)
  })
)

export const ProjectIntentGet = lazyZodSchema(() =>
  z.object({ projectId: requiredString('Missing project id') })
)

export const ProjectIntentSet = lazyZodSchema(() =>
  z.object({ projectId: requiredString('Missing project id'), text: z.string().max(8000) })
)

/** Settings' Look now, and a new bot's onboarding: start a look without waiting for its hours. */
export const BotLookNow = lazyZodSchema(() => z.object({ botId: requiredString('Missing bot id') }))

/** The owner saw the bot's Up next: what it lists stops counting as new. */
export const BotUpNextSeen = lazyZodSchema(() =>
  z.object({ botId: requiredString('Missing bot id') })
)

/** `orca bot look-around set`: the bot changes its own Look around when its owner asks in chat. */
export const BotLookAroundSet = lazyZodSchema(() =>
  z.object({
    /** Absent: the bot whose chat ran the command. */
    botId: OptionalString,
    callerSessionId: OptionalString,
    on: z.boolean().optional(),
    every: z.enum(LOOK_AROUND_EVERY_CHOICES).optional(),
    weekdaysOnly: z.boolean().optional(),
    focus: z.string().trim().max(LOOK_AROUND_FOCUS_MAX_LENGTH).optional()
  })
)

export type BotLookAroundSetParams = z.infer<typeof BotLookAroundSet>

/** `orca bot always-on set`: turns a bot's Insights on or off, or changes when it may review. */
export const BotAlwaysOnSet = lazyZodSchema(() =>
  z.object({
    /** Absent: the bot whose chat ran the command. */
    botId: OptionalString,
    callerSessionId: OptionalString,
    on: z.boolean().optional(),
    days: z.enum(ALWAYS_ON_DAYS).optional(),
    fromHour: z.number().int().min(0).max(23).optional(),
    toHour: z.number().int().min(1).max(24).optional()
  })
)

export type BotAlwaysOnSetParams = z.infer<typeof BotAlwaysOnSet>

/** `orca bot connectors --offer`: the bot asks Orca to show its owner a Connect card in this chat. */
export const BotConnectorOffer = lazyZodSchema(() =>
  z
    .object({
      callerSessionId: requiredString('Run this from your chat.'),
      source: z.enum(OFFER_SOURCES),
      workspace: z.string().trim().min(1).max(200).optional()
    })
    .refine((offer) => offer.source !== 'google' || offer.workspace === undefined, {
      message: 'Google takes no --workspace.',
      path: ['workspace']
    })
)

export const BotConnectors = lazyZodSchema(() =>
  z.object({
    callerSessionId: requiredString("Run this from a bot's chat.")
  })
)

/** How a bot request on a card in the owner's chat stands. */
export const BotRequestOutcomeParams = lazyZodSchema(() =>
  z.object({
    messageId: requiredString('Missing messageId'),
    /** Asked of an agent on a paired computer: read from this host's own record of the ask. */
    onClient: z.boolean().optional()
  })
)

/** Read a bot's Tidy-up, or start one now. */
export const BotTidyUpAct = lazyZodSchema(() =>
  z.object({ botId: requiredString('Missing bot id') })
)

/** Undo the tidy-up the owner reviewed, by its History row; a newer one is never undone in its place. */
export const BotTidyUpUndo = lazyZodSchema(() =>
  z.object({
    botId: requiredString('Missing bot id'),
    rowId: requiredString('Missing row id')
  })
)
