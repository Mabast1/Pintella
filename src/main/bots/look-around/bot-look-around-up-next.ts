// Up next projection for clients: visible open suggestions and the look-around status summary.
import type { Bot } from '../../../shared/bot-types'
import {
  lookAroundSupported,
  type BotUpNext,
  type Suggestion,
  type UpNextState
} from '../../../shared/bots/look-around/bot-look-around'
import { effectiveLookAround } from '../../../shared/bots/bot-always-on'
import { insightFields } from '../../../shared/bots/bot-insight'
import { botRunFailure } from '../runs/bot-run-failure-code'
import { expired, type BotLookState, type StoredSuggestion } from './bot-look-around-state'

function visible(entry: StoredSuggestion): Suggestion {
  return {
    id: entry.id,
    title: entry.title,
    why: entry.why,
    ask: entry.ask,
    ...(entry.link ? { link: entry.link } : {}),
    ...(entry.source ? { source: entry.source } : {}),
    ...insightFields(entry),
    createdAt: entry.createdAt
  }
}

export function upNextItems(state: BotLookState, now: number): Suggestion[] {
  return expired(state, now)
    .suggestions.filter((entry) => entry.status === 'open')
    .map(visible)
}

export function upNextState(state: BotLookState, nextAt: number | undefined): UpNextState {
  const current = state.runs.find((run) => run.endedAt === undefined)
  const last = state.runs.toReversed().find((run) => run.endedAt !== undefined)
  return {
    running: current !== undefined,
    ...(current ? { runSessionId: current.sessionId } : {}),
    seenAt: state.seenAt ?? 0,
    ...(last?.endedAt !== undefined
      ? { lastLookedAt: last.endedAt, tookMs: last.endedAt - last.startedAt }
      : {}),
    ...(last ? { lastSessionId: last.sessionId } : {}),
    ...(last?.error ? { error: last.error, failure: botRunFailure(last.error) } : {}),
    ...(nextAt !== undefined ? { nextAt } : {}),
    ...(state.alwaysOn?.note ? { reviewNote: state.alwaysOn.note } : {}),
    ...(state.alwaysOn?.brief ? { brief: state.alwaysOn.brief } : {}),
    ...(state.alwaysOn?.briefByOwner ? { briefByOwner: true as const } : {})
  }
}

export function lookAroundOn(bot: Pick<Bot, 'agent' | 'lookAround' | 'alwaysOn'>): boolean {
  return effectiveLookAround(bot).on && lookAroundSupported(bot.agent)
}

/** The bot's Up next as clients draw it; undefined while Look around is off or can't run. */
export function lookAroundUpNext(
  store: { get: (botId: string) => BotLookState },
  bot: Pick<Bot, 'id' | 'agent' | 'lookAround' | 'alwaysOn'>,
  now: number,
  nextAt?: number,
  /** A slot is owed now and starts once the host is in full wake. */
  dueNow = false
): BotUpNext | undefined {
  if (!lookAroundOn(bot)) {
    return undefined
  }
  const state = store.get(bot.id)
  const upNext = upNextState(state, nextAt)
  return {
    state: dueNow && !upNext.running ? { ...upNext, dueNow: true } : upNext,
    items: upNextItems(state, now)
  }
}
