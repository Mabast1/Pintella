// What this host keeps about standing instructions, made with the runtime: a session's launch asks
// it for its rules long before any instruction runs.
import type { BotChangeScope } from '../../shared/bots/bot-change-scope'
import type { BotWaitingActions } from '../../shared/bots/bot-waiting-actions'
import type { StandingLogEntry } from '../../shared/bots/standing-instruction-log-entry'
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'
import { BotLookAroundStore, lookAroundFileIo, lookAroundStoreFile } from './bot-look-around-store'
import { StandingInstructionLog, standingInstructionLogFile } from './standing-instruction-log'
import {
  StandingInstructionProposals,
  standingProposalsFile
} from './standing-instruction-proposals'
import {
  StandingInstructionSecrets,
  standingInstructionSecretsFile
} from './standing-instruction-secrets'
import {
  StandingInstructionSessions,
  standingInstructionSessionsFile
} from './standing-instruction-sessions'
import {
  StandingInstructionStore,
  standingInstructionStoreFile
} from './standing-instruction-store'
import { expireWaitingActions } from './standing-instruction-waiting'

export type StandingInstructionRecords = {
  store: StandingInstructionStore
  log: StandingInstructionLog
  sessions: StandingInstructionSessions
  secrets: StandingInstructionSecrets
  proposals: StandingInstructionProposals
  forgetBot(botId: string): void
  /** What waits for each bot's owner. */
  waitingActions(): BotWaitingActions
  /** Lets go of what waited longer than its owner is given. */
  expireWaiting(now: number): void
}

export function runtimeStandingRecords(
  notify: (scope: BotChangeScope) => void
): StandingInstructionRecords {
  const at = (file: (userDataPath: string) => string) => () => file(getProfileUserDataPath())
  const waitingActions = (): BotWaitingActions => {
    const byBot: Record<string, { count: number; at: number }> = {}
    let waiting: readonly StandingLogEntry[] = []
    try {
      waiting = store.all().length > 0 ? log.waiting() : []
    } catch (error) {
      // Nothing acts without its log; the badges of everything else still count.
      console.warn('[bots] could not count the actions waiting for an owner', error)
    }
    for (const { instructionId, at: asked } of waiting) {
      const botId = store.get(instructionId)?.botId
      if (botId) {
        const { count = 0, at: newest = 0 } = byBot[botId] ?? {}
        byBot[botId] = { count: count + 1, at: Math.max(newest, asked) }
      }
    }
    return byBot
  }
  let counted = '{}'
  const onChange = (): void => {
    const before = counted
    counted = JSON.stringify(waitingActions())
    // Every badge counts these, but most lines of a run leave them as they were.
    notify({ kinds: counted === before ? ['lookAround'] : ['lookAround', 'items'] })
  }
  const store = new StandingInstructionStore(at(standingInstructionStoreFile), onChange)
  const log = new StandingInstructionLog(at(standingInstructionLogFile), Date.now, onChange)
  return {
    store,
    log,
    sessions: new StandingInstructionSessions(at(standingInstructionSessionsFile)),
    secrets: new StandingInstructionSecrets(at(standingInstructionSecretsFile)),
    proposals: new StandingInstructionProposals(at(standingProposalsFile), onChange),
    waitingActions,
    forgetBot: (botId) => store.list(botId).forEach(({ id }) => store.remove(id)),
    expireWaiting: (now) => {
      if (store.all().length > 0) {
        expireWaitingActions(log, now)
      }
    }
  }
}

/** The look-around record, which also answers for the sessions that run standing instructions. */
export function runtimeLookAroundStore(
  sessions: StandingInstructionSessions,
  onChange: (runSessions: ReadonlySet<string>) => void
): BotLookAroundStore {
  return new BotLookAroundStore(
    lookAroundFileIo(() => lookAroundStoreFile(getProfileUserDataPath())),
    onChange,
    sessions
  )
}
