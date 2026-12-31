// OctoTEK: what of a colleague (bot) follows its owner to every computer they sign in on. Who it is
// and how it looks: name, agent and model, picture, role badge, SOUL.md and its own skills. Never its
// chats, memory, members, connector links, tools' sign-ins, schedules or anything naming this computer.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { AGENT_CHAT_PERMISSION_MODES } from '../agent-launch/permissions/agent-chat-permission-mode'
import { BOT_AGENTS, BotNameSchema } from '../bots/core/bot-record-schemas'
import { BotLaunchSchema } from '../bots/chats/bot-launch'
import { BotProviderAccountSchema } from '../bots/settings/bot-provider-account'
import { BotAvatarColorSchema } from '../bots/avatars/bot-avatar-color'
import { BotStoredOutfitSchema } from '../bots/avatars/bot-avatar-outfit'
import { BOT_ROLE_COLORS, BOT_ROLE_MAX_LENGTH } from '../branding/octotek-bot-role'
import { isSettableBotAvatar, MAX_BOT_AVATAR_BYTES } from '../bot-avatar'

export const COLLEAGUE_SNAPSHOT_VERSION = 1
export const COLLEAGUE_SOUL_MAX_CHARS = 200_000
export const COLLEAGUE_SKILL_FILE_MAX_CHARS = 256 * 1024
export const COLLEAGUE_SKILLS_MAX_CHARS = 1536 * 1024
export const COLLEAGUE_SKILL_FILES_MAX = 300
const SKILL_PATH_MAX_DEPTH = 8

/** One path segment: no leading dot (so never `.` or `..`), no separators. */
const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9._ -]{0,127}$/

/** A skills/-relative file path that stays inside skills/ on every platform. */
export function isColleagueSkillPath(path: string): boolean {
  const segments = path.split('/')
  return (
    segments.length >= 2 &&
    segments.length <= SKILL_PATH_MAX_DEPTH &&
    segments.every((segment) => SEGMENT.test(segment) && !segment.endsWith('.'))
  )
}

export const ColleagueSnapshotSchema = lazyZodSchema(() =>
  z.object({
    v: z.literal(COLLEAGUE_SNAPSHOT_VERSION),
    name: BotNameSchema,
    agent: z.enum(BOT_AGENTS),
    launch: BotLaunchSchema.optional(),
    /** Whose account it runs on, never the sign-in; no email is System default. Null follows each
     *  computer's own; absent is an older app's copy, which says nothing. */
    providerAccount: BotProviderAccountSchema.omit({ accountId: true })
      .nullable()
      .optional()
      .catch(undefined),
    permissionMode: z.enum(AGENT_CHAT_PERMISSION_MODES).optional(),
    /** A mascot or emoji; null with `imagePng` for an uploaded picture. */
    avatar: z.string().max(200).nullable().refine(isSettableBotAvatar),
    avatarColor: BotAvatarColorSchema.optional(),
    avatarOutfit: BotStoredOutfitSchema.optional(),
    /** The uploaded picture, base64 PNG. */
    imagePng: z
      .string()
      .max(Math.ceil((MAX_BOT_AVATAR_BYTES * 4) / 3) + 4)
      .regex(/^[A-Za-z0-9+/]+=*$/)
      .optional(),
    role: z.string().max(BOT_ROLE_MAX_LENGTH).optional(),
    /** The badge's role as shown (typed or picked from its name and SOUL.md); display only, never applied. */
    roleShown: z.string().max(BOT_ROLE_MAX_LENGTH).optional().catch(undefined),
    /** Still in first-run setup: it stays so on the other computers too. */
    setupPending: z.literal(true).optional().catch(undefined),
    roleColor: z.enum(BOT_ROLE_COLORS).optional(),
    soul: z.string().max(COLLEAGUE_SOUL_MAX_CHARS).nullable(),
    skills: z
      .array(
        z.object({
          path: z.string().max(1024).refine(isColleagueSkillPath),
          text: z.string().max(COLLEAGUE_SKILL_FILE_MAX_CHARS)
        })
      )
      .max(COLLEAGUE_SKILL_FILES_MAX)
  })
)

export type ColleagueSnapshot = z.infer<typeof ColleagueSnapshotSchema>

/** A snapshot from the account, or null when it is malformed or from a newer OctoTEK. */
export function parseColleagueSnapshot(value: unknown): ColleagueSnapshot | null {
  const parsed = ColleagueSnapshotSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

/** Why a snapshot doesn't fit, by field (`imagePng`, `skills.3.path`), for the sync status. */
export function colleagueSnapshotProblem(value: unknown): string | null {
  const parsed = ColleagueSnapshotSchema.safeParse(value)
  if (parsed.success) {
    return null
  }
  const fields = [
    ...new Set(parsed.error.issues.map((issue) => issue.path.join('.') || 'snapshot'))
  ]
  return `unsupported ${fields.slice(0, 3).join(', ')}`
}

/** The same snapshot always serializes the same way, so its hash says whether anything changed. */
export function canonicalColleagueSnapshot(snapshot: ColleagueSnapshot): string {
  const skills = [...snapshot.skills].sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0
  )
  return JSON.stringify({
    v: snapshot.v,
    name: snapshot.name,
    agent: snapshot.agent,
    launch: snapshot.launch ?? null,
    // Only when set, so a colleague without one keeps the hash it has.
    ...(snapshot.providerAccount ? { providerAccount: snapshot.providerAccount } : {}),
    permissionMode: snapshot.permissionMode ?? null,
    avatar: snapshot.avatar,
    avatarColor: snapshot.avatarColor ?? null,
    avatarOutfit: snapshot.avatarOutfit ?? null,
    imagePng: snapshot.imagePng ?? null,
    role: snapshot.role ?? null,
    roleShown: snapshot.roleShown ?? null,
    setupPending: snapshot.setupPending ?? null,
    roleColor: snapshot.roleColor ?? null,
    soul: snapshot.soul,
    skills
  })
}
