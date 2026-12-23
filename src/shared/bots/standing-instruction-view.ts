// What a colleague's page shows of its standing instructions, read from the host.
import type { StandingInstruction } from './standing-instruction'
import type { StandingLogEntry } from './standing-instruction-log-entry'

export type StandingInstructionView = StandingInstruction & {
  /** The webhook other apps call to start it. */
  hookId?: string
  /** Whether Try it now has something to start it with. */
  canTry: boolean
  lastRun?: { at: number; error?: string }
}

export type StandingListView = {
  /** The switch that stops every instruction on this computer. */
  paused: boolean
  /** False when this app can't read the file, so none run. */
  readable: boolean
  instructions: StandingInstructionView[]
  /** What waits for the owner, oldest first. */
  waiting: StandingLogEntry[]
  /** What it told the owner, or may have done, that they haven't seen yet, oldest first. */
  news?: StandingLogEntry[]
  /** What happened lately, newest first, one line for each action. */
  recent: StandingLogEntry[]
}
