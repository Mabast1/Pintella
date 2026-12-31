import {
  suggest,
  SUGGEST_REFUSALS,
  type SuggestInput,
  type SuggestOutcome
} from './bot-look-around-state'
import { insightRefusal } from '../bot-always-on-state'
import type { BotLookAroundStore } from './bot-look-around-store'

/** Insights are an Always on review's alone: a plain look's step is a suggestion, whatever it says. */
function plainStep({ title, why, ask, link }: SuggestInput): SuggestInput {
  return { title, why, ask, ...(link ? { link } : {}) }
}

/** Saves a next step from `orca bot suggest` or the run's own tool, under the same checks. */
export function suggestFromLook(
  store: Pick<BotLookAroundStore, 'botOfLook' | 'update'>,
  sessionId: string,
  given: SuggestInput
): SuggestOutcome {
  const botId = store.botOfLook(sessionId)
  if (!botId) {
    return { ok: false, refusal: SUGGEST_REFUSALS.notALook }
  }
  return store.update(botId, (state) => {
    const now = Date.now()
    const review = state.alwaysOn?.reviewSession === sessionId
    const input = review ? given : plainStep(given)
    const refusal = insightRefusal(state, input, now, review)
    if (refusal) {
      return { state, result: { ok: false as const, refusal } }
    }
    const next = suggest(state, sessionId, input, now)
    return { state: next.state, result: next.outcome }
  })
}
