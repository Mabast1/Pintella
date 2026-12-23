// What this host keeps about standing instructions, made with the runtime: a session's launch asks
// it for its rules long before any instruction runs.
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
  /** Lets go of what waited longer than its owner is given. */
  expireWaiting(now: number): void
}

export function runtimeStandingRecords(onChange: () => void): StandingInstructionRecords {
  const at = (file: (userDataPath: string) => string) => () => file(getProfileUserDataPath())
  const store = new StandingInstructionStore(at(standingInstructionStoreFile), onChange)
  const log = new StandingInstructionLog(at(standingInstructionLogFile), Date.now, onChange)
  return {
    store,
    log,
    sessions: new StandingInstructionSessions(at(standingInstructionSessionsFile)),
    secrets: new StandingInstructionSecrets(at(standingInstructionSecretsFile)),
    proposals: new StandingInstructionProposals(at(standingProposalsFile), onChange),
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
