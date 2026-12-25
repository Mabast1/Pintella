// Always on: a bot reviews its work in the background and lists Insights. A second mode of Look
// around, off unless its owner turns it on; absent means off, so existing bots never change.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  botLookAround,
  lookAroundSupported,
  type BotLookAround
} from './look-around/bot-look-around'

export const ALWAYS_ON_DAYS = ['weekdays', 'every-day'] as const
export type AlwaysOnDays = (typeof ALWAYS_ON_DAYS)[number]

export const BotAlwaysOnSchema = lazyZodSchema(() =>
  z.object({
    on: z.boolean(),
    // A choice a newer client saved reads as the default rather than voiding the bot.
    days: z.enum(ALWAYS_ON_DAYS).catch('weekdays'),
    /** Local hour reviews may start from, 0 to 23. */
    fromHour: z.number().int().min(0).max(23).catch(8),
    /** Local hour reviews stop at, 1 to 24; at or below `fromHour` the window runs overnight. */
    toHour: z.number().int().min(1).max(24).catch(20),
    /** When it was last turned on. */
    since: z.number().optional()
  })
)

export type BotAlwaysOn = z.infer<typeof BotAlwaysOnSchema>

export const ALWAYS_ON_DEFAULTS: BotAlwaysOn = {
  on: false,
  days: 'weekdays',
  fromHour: 8,
  toHour: 20
}

export const ALWAYS_ON_LIMITS = {
  findingsPerReview: 5,
  ideasPerDay: 3,
  openCards: 15,
  reviewsPerDay: 12,
  proof: 600,
  brief: 1500
} as const

/** A project's intent, as its owner writes it for every colleague on the project. */
export const PROJECT_INTENT_MAX = 2000

/** The bot's setting, or off with the defaults when it was never turned on. */
export function botAlwaysOn(bot: { alwaysOn?: BotAlwaysOn }): BotAlwaysOn {
  return bot.alwaysOn ?? ALWAYS_ON_DEFAULTS
}

/** Always on is on and the bot's agent can be held to reads. */
export function alwaysOnActive(bot: { agent: string; alwaysOn?: BotAlwaysOn }): boolean {
  return botAlwaysOn(bot).on && lookAroundSupported(bot.agent)
}

/** Always on reviews a project, so it only runs for a bot that is in one. */
export function reviewsProject(bot: {
  agent: string
  alwaysOn?: BotAlwaysOn
  projectId?: string | null
}): boolean {
  return alwaysOnActive(bot) && Boolean(bot.projectId)
}

/** Only the fields an edit names change; turning it on stamps when. */
export function patchAlwaysOn(
  setting: BotAlwaysOn,
  patch: Partial<Omit<BotAlwaysOn, 'since'>>,
  now: number
): BotAlwaysOn {
  const on = patch.on ?? setting.on
  const since = on && !setting.on ? now : setting.since
  return {
    on,
    days: patch.days ?? setting.days,
    fromHour: patch.fromHour ?? setting.fromHour,
    toHour: patch.toHour ?? setting.toHour,
    ...(since !== undefined ? { since } : {})
  }
}

/** Whether `now` falls in the hours and days reviews may run, on the host's wall clock. */
export function alwaysOnWithinHours(
  setting: Pick<BotAlwaysOn, 'days' | 'fromHour' | 'toHour'>,
  now: number
): boolean {
  const at = new Date(now)
  const day = at.getDay()
  if (setting.days === 'weekdays' && (day === 0 || day === 6)) {
    return false
  }
  const hour = at.getHours()
  return setting.fromHour < setting.toHour
    ? hour >= setting.fromHour && hour < setting.toHour
    : hour >= setting.fromHour || hour < setting.toHour
}

/** The local hours a review may start at: every two hours through the window. */
export function alwaysOnHours(setting: Pick<BotAlwaysOn, 'fromHour' | 'toHour'>): number[] {
  const span =
    setting.fromHour < setting.toHour
      ? setting.toHour - setting.fromHour
      : 24 - setting.fromHour + setting.toHour
  const hours: number[] = []
  for (let offset = 0; offset < span; offset += 2) {
    hours.push((setting.fromHour + offset) % 24)
  }
  return hours.sort((a, b) => a - b)
}

/** The Look around setting the background runner follows. With Always on off it is the bot's own,
 *  untouched; with it on, looks run on the Always on days even where Look around itself is off. */
export function effectiveLookAround(bot: {
  agent: string
  lookAround?: BotLookAround
  alwaysOn?: BotAlwaysOn
}): BotLookAround & { hours?: readonly number[] } {
  const own = botLookAround(bot)
  if (!alwaysOnActive(bot)) {
    return own
  }
  const setting = botAlwaysOn(bot)
  const since = Math.max(own.on ? (own.since ?? 0) : 0, own.on ? 0 : (setting.since ?? 0))
  return {
    ...own,
    on: true,
    weekdaysOnly: setting.days === 'weekdays',
    hours: alwaysOnHours(setting),
    ...(since > 0 ? { since } : {})
  }
}
