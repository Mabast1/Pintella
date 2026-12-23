// How long an action waits for its owner.
import { STANDING_LIMITS } from '../../shared/bots/standing-instruction'
import type { StandingLogEntry } from '../../shared/bots/standing-instruction-log-entry'
import type { StandingInstructionLog } from './standing-instruction-log'

const DAY_MS = 24 * 60 * 60 * 1000

export const waitedTooLong = (entry: StandingLogEntry, now: number): boolean =>
  now - entry.at > STANDING_LIMITS.waitingDays * DAY_MS

export function endWaiting(
  log: Pick<StandingInstructionLog, 'append'>,
  entry: StandingLogEntry,
  result: 'skipped' | 'expired',
  now: number
): void {
  const { step: _step, ...rest } = entry
  log.append({ ...rest, at: now, by: 'owner', result })
}

export function expireWaitingActions(
  log: Pick<StandingInstructionLog, 'append' | 'waiting'>,
  now: number
): void {
  log
    .waiting()
    .filter((entry) => waitedTooLong(entry, now))
    .forEach((entry) => endWaiting(log, entry, 'expired', now))
}
