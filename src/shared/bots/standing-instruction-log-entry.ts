// One line of what a standing instruction did. An action's lines share a key; the last one says
// where it stands.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { StandingStepSchema } from './standing-instruction'

export const STANDING_RESULTS = [
  /** Looked something up; names only, never what it found. */
  'read',
  /** Worth telling the owner; nothing was done. */
  'told',
  /** Waits for the owner to press Do it. */
  'waiting',
  /** Handed to the app it changes; still the last line after a crash, so never done twice. */
  'started',
  'done',
  /** Nothing changed. */
  'failed',
  /** The app it changes gave no clear answer. */
  'unknown',
  'skipped',
  'expired',
  /** The app refused it: not one of the confirmed steps, over a limit, or switched off. */
  'refused',
  /** The run ended. */
  'ended'
] as const
export type StandingResult = (typeof STANDING_RESULTS)[number]

export const StandingLogEntrySchema = lazyZodSchema(() =>
  z.object({
    at: z.number(),
    instructionId: z.string(),
    revision: z.number(),
    runId: z.string(),
    key: z.string(),
    stepId: z.string().optional(),
    label: z.string(),
    by: z.enum(['colleague', 'owner']),
    result: z.enum(STANDING_RESULTS),
    /** What started the run, as the owner would name it. */
    cause: z.string().optional(),
    /** The one thing it is about, by its own id, where a run covers several. */
    item: z.string().optional(),
    /** The exact values, fixed and filled in; Do it performs these and nothing else. */
    input: z.record(z.string(), z.unknown()).optional(),
    /** While it waits: the step as it was confirmed, so a later change to the terms can't bend it. */
    step: StandingStepSchema.optional(),
    summary: z.string().optional(),
    link: z.string().optional(),
    /** Its owner has seen what it told them, or that it may have worked. */
    seen: z.boolean().optional(),
    /** A saved Gmail draft that Send sends. */
    draftRef: z.string().optional()
  })
)
export type StandingLogEntry = z.infer<typeof StandingLogEntrySchema>
