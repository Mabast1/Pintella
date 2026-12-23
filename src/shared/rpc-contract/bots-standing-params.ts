import * as z from 'zod'
import { STANDING_PERMISSIONS } from '../bots/standing-instruction'
import { StandingDraftSchema } from '../bots/standing-instruction-proposal'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { OptionalString, requiredString } from './rpc-param-primitives'

const CALLER = 'Run this from a colleague’s chat.'

export const StandingList = lazyZodSchema(() =>
  z.object({ botId: OptionalString, callerSessionId: OptionalString })
)

/** From the colleague's chat: puts a card there and gives no permission. */
export const StandingPropose = lazyZodSchema(() =>
  z.object({
    callerSessionId: requiredString(CALLER),
    /** The instruction it changes, by its id. */
    changes: OptionalString,
    draft: StandingDraftSchema
  })
)

export const StandingTools = lazyZodSchema(() =>
  z.object({
    callerSessionId: requiredString(CALLER),
    via: z.enum(['google', 'connector', 'mcp', 'composio']).optional(),
    server: OptionalString,
    tool: OptionalString
  })
)

const createStepChoices = () =>
  z
    .array(
      z.object({
        id: requiredString('Missing step'),
        permission: z.enum(STANDING_PERMISSIONS),
        people: z.array(z.string().max(320)).max(50).optional()
      })
    )
    .max(20)

export const StandingProposalRef = lazyZodSchema(() =>
  z.object({ id: requiredString('Missing card') })
)

export const StandingConfirm = lazyZodSchema(() =>
  z.object({
    id: requiredString('Missing card'),
    steps: createStepChoices(),
    /** API keys the owner typed, by reference. */
    keys: z.record(z.string(), z.string().max(10_000)).default({})
  })
)

export const StandingChoose = lazyZodSchema(() =>
  z.object({ id: requiredString('Missing instruction'), steps: createStepChoices() })
)

export const StandingInstructionRef = lazyZodSchema(() =>
  z.object({ id: requiredString('Missing instruction') })
)

export const StandingSetEnabled = lazyZodSchema(() =>
  z.object({
    id: requiredString('Missing instruction'),
    enabled: z.boolean(),
    callerSessionId: OptionalString
  })
)

export const StandingSetAllPaused = lazyZodSchema(() => z.object({ paused: z.boolean() }))

export const StandingAnswer = lazyZodSchema(() =>
  z.object({
    key: requiredString('Missing action'),
    answer: z.enum(['do', 'skip']),
    /** Fields the owner changed first. */
    edited: z.record(z.string(), z.unknown()).default({})
  })
)
