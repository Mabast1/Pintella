// What one run tells its owner: a notice, and every line of it in the Home Chat, where it stays.
import type { StandingStep } from '../../shared/bots/standing-instruction'
import type { StandingLogEntry } from '../../shared/bots/standing-instruction-log-entry'
import { standingFilledText } from '../../shared/bots/standing-instruction-words'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import { BOT_COULD_NOT_FINISH_COPY } from './automations/bot-could-not-finish'
import { botOwnerNoticeText } from './core/bot-owner-notice-copy'
import type { StandingRunEnd } from './standing-instruction-run'

const NOTICE_CHARS = 300

/** Everything a run had for its owner; null when that was nothing. */
export function standingToldText(
  lines: readonly StandingLogEntry[],
  steps: readonly StandingStep[] = []
): string | null {
  const told = lines
    .filter(({ result }) => result === 'told')
    .map((line) => {
      const filled = line.stepId ? standingFilledText(line, steps) : null
      return filled ? `${line.label}: ${filled}` : (line.summary ?? line.label)
    })
  return told.length > 0 ? told.join('\n\n') : null
}

function shortened(text: string): string {
  if (text.length <= NOTICE_CHARS) {
    return text
  }
  const cut = sliceAtCodeUnitLimit(text, NOTICE_CHARS)
  // Between words, where the language has spaces.
  return `${(/^(.+)\s\S*$/s.exec(cut)?.[1] ?? cut).trimEnd()}…`
}

/** One notice a run at most: what waits for the owner and what it told them, else a new failure. */
export function standingNotice({
  bot,
  name,
  counts,
  told,
  newlyFailed
}: {
  bot: string
  name: string
  counts: StandingRunEnd['counts']
  told: string | null
  newlyFailed: boolean
}): { title: string; body: string } | null {
  const said = told && shortened(told)
  if (counts.waiting > 0) {
    return {
      title: botOwnerNoticeText('standingWaiting', { bot }),
      body: [botOwnerNoticeText('standingWaitingBody', { name }), said].filter(Boolean).join('\n')
    }
  }
  if (said) {
    return { title: botOwnerNoticeText('standingTold', { bot, name }), body: said }
  }
  return newlyFailed || counts.failed > 0
    ? {
        title: BOT_COULD_NOT_FINISH_COPY.title(bot),
        body: BOT_COULD_NOT_FINISH_COPY.turnEnded(name)
      }
    : null
}
