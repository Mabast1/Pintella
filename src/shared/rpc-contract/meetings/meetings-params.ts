// Pintella: params of the meetings.* RPC methods the CLI calls for people and colleagues.
import { z } from 'zod'
import { isMeetingVoiceId } from '../../octotek/meetings'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

/** `botToken` names the calling colleague's run; the host checks whom it works for. */
const caller = () => ({ botToken: z.string().max(512).optional() })
const id = () => z.string().regex(/^[\w.:-]{1,128}$/)
const planId = () => z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/)
/** Which colleague; left out, the colleague that calls. */
const colleague = () => ({ botId: id().optional() })
/** Which Stage: a call's, the private rehearsal's, or (neither) the one call the colleague is in. */
const stage = () => ({
  ...colleague(),
  meetingId: id().optional(),
  rehearsal: z.boolean().optional()
})

export const MeetingsListParams = lazyZodSchema(() => z.object({ ...caller(), ...colleague() }))

export const MeetingsColleagueParams = lazyZodSchema(() =>
  z.object({ ...caller(), ...colleague() })
)

export const MeetingsItemParams = lazyZodSchema(() => z.object({ ...caller(), meetingId: id() }))

export const MeetingsJoinParams = lazyZodSchema(() =>
  z.object({
    ...caller(),
    botIds: z.array(id()).max(20),
    url: z.string().trim().min(1).max(4_000),
    title: z.string().trim().min(1).max(200).optional()
  })
)

export const MeetingsLeaveParams = lazyZodSchema(() =>
  z.object({ ...caller(), meetingId: id(), botId: id().optional() })
)

export const MeetingsFollowUpParams = lazyZodSchema(() =>
  z.object({ ...caller(), meetingId: id(), fresh: z.boolean().optional() })
)

/** Who may invite a colleague and whose questions it answers are access: people set those in the app. */
export const MeetingsConfigureParams = lazyZodSchema(() =>
  z.object({
    ...caller(),
    ...colleague(),
    joinMessage: z.string().trim().max(500).optional(),
    voiceId: z.string().refine(isMeetingVoiceId).nullable().optional(),
    speaking: z.enum(['addressed', 'off']).optional()
  })
)

export const MeetingsCallerParams = lazyZodSchema(() => z.object({ ...caller() }))

export const MeetingsPreferBrowserParams = lazyZodSchema(() =>
  z.object({
    ...caller(),
    device: z
      .string()
      .regex(/^[\w-]{8,64}$/)
      .nullable()
  })
)

export const MeetingsSaveDemoParams = lazyZodSchema(() =>
  z.object({
    ...caller(),
    ...colleague(),
    planId: planId(),
    /** Refuse when the colleague already has a demo with this id. */
    create: z.boolean().optional(),
    /** What is left out stays as it is. */
    changes: z.object({
      title: z.string().trim().min(1).max(80).optional(),
      summary: z.string().trim().max(300).optional(),
      url: z.string().trim().max(2_000).optional(),
      allow: z.array(z.string().trim().min(1).max(253)).max(20).optional(),
      openingTitle: z.string().trim().max(140).optional(),
      openingSubtitle: z.string().trim().max(280).optional(),
      talkingPoints: z.string().trim().max(4_000).optional()
    })
  })
)

export const MeetingsStageParams = lazyZodSchema(() => z.object({ ...caller(), ...stage() }))

export const MeetingsStartDemoParams = lazyZodSchema(() =>
  z.object({ ...caller(), ...stage(), planId: planId() })
)

export const MeetingsStageControlParams = lazyZodSchema(() =>
  z.object({
    ...caller(),
    ...stage(),
    action: z.discriminatedUnion('action', [
      z.object({ action: z.literal('go'), index: z.number().int().min(0) }),
      z.object({ action: z.enum(['stop', 'share', 'pause', 'resume']) })
    ])
  })
)

export const MeetingsRehearseParams = lazyZodSchema(() =>
  z.object({
    ...caller(),
    ...colleague(),
    question: z.string().trim().min(1).max(1_000),
    fresh: z.boolean().optional()
  })
)
