// OctoTEK: what is known about a watched folder only while the app runs.
import type { WatchPassInput } from './watch-pass'
import type { WatchFindings } from './watch-record'

/** What a check found; the rest is about when to look next. */
export type Live = WatchFindings & {
  dueAt: number
  /** For the next check only, however it ends: after a failure the question is asked again. */
  removal: WatchPassInput['removal']
  retry: boolean
  running: boolean
  /** Knowledge answered, but its files cannot be removed; stopping once more gives up on them. */
  stuck: boolean
}

export const newLive = (): Live => ({
  state: 'pending',
  error: null,
  progress: null,
  removalCount: 0,
  problems: [],
  files: 0,
  dueAt: 0,
  removal: null,
  retry: true,
  running: false,
  stuck: false
})
