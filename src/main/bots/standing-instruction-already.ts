// What a run hears when it names something a second time.
import type { StandingStep } from '../../shared/bots/standing-instruction'
import type { StandingLogEntry } from '../../shared/bots/standing-instruction-log-entry'
import { standingFilledText } from '../../shared/bots/standing-instruction-words'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'

const QUOTED_CHARS = 200

/** Says what was handled under this name before: a run can name two different things alike. */
export function alreadyText(before: StandingLogEntry, step?: StandingStep): string {
  const about = step
    ? standingFilledText(before, [step])
    : before.summary && sliceAtCodeUnitLimit(before.summary, QUOTED_CHARS)
  const state =
    before.result === 'waiting'
      ? 'This already waits for your owner'
      : before.result === 'told'
        ? 'Your owner was already told'
        : 'This was already handled'
  return `${state}${about ? `: ${JSON.stringify(about)}` : ''}. If yours is a different one, ask again with its own id as "item", never a name that can come up twice. If it is the same one, leave it.`
}
