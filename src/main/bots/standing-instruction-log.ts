// What standing instructions did, one JSON line each, kept 90 days. It is also the record that
// stops an action from happening twice, so a line is on disk before the action leaves the app.
import { appendFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDefinitiveAbsence } from '../../shared/errors/definitive-filesystem-absence'
import { STANDING_LIMITS } from '../../shared/bots/standing-instruction'
import {
  type StandingLogEntry,
  StandingLogEntrySchema
} from '../../shared/bots/standing-instruction-log-entry'
import { writeFileAtomically } from '../filesystem/atomic-file-publication'

const DAY_MS = 24 * 60 * 60 * 1000

export function standingInstructionLogFile(userDataPath: string): string {
  return join(userDataPath, 'bot-standing-instructions-log.jsonl')
}

const CLOSED_MIDWAY = "The app closed while this was underway, so it isn't tried again."

type Line = { text: string; entry: StandingLogEntry | null }

/** Null for a line a crash cut short; a newer app's line is kept in the file without being read. */
function parseLine(text: string): Line | null {
  try {
    return { text, entry: StandingLogEntrySchema.safeParse(JSON.parse(text)).data ?? null }
  } catch {
    return null
  }
}

export class StandingInstructionLog {
  private entries: StandingLogEntry[] | null = null
  private lastByKey = new Map<string, StandingLogEntry>()

  constructor(
    private readonly path: () => string,
    private readonly now: () => number,
    private readonly onChange: () => void = () => {}
  ) {}

  /** Throws when the file is there but can't be read: without it nothing may act. */
  private all(): StandingLogEntry[] {
    if (this.entries) {
      return this.entries
    }
    let text = ''
    try {
      text = readFileSync(this.path(), 'utf8')
    } catch (error) {
      if (!isDefinitiveAbsence(error)) {
        throw error
      }
    }
    const lines = text.split('\n').filter(Boolean)
    const oldest = this.now() - STANDING_LIMITS.logDays * DAY_MS
    const kept = lines
      .map(parseLine)
      .filter((line): line is Line => line !== null && (line.entry?.at ?? oldest) >= oldest)
    // Also ends a line a crash cut short, so the next one starts on its own.
    if (kept.length !== lines.length || (text && !text.endsWith('\n'))) {
      writeFileAtomically(this.path(), kept.map(({ text: line }) => `${line}\n`).join(''), {
        mode: 0o600
      })
    }
    this.entries = kept.flatMap(({ entry }) => (entry ? [entry] : []))
    this.lastByKey = new Map(this.entries.map((entry) => [entry.key, entry]))
    // Still underway when the app closed: nobody knows whether it went through.
    for (const entry of this.lastByKey.values()) {
      if (entry.result === 'started') {
        this.lastByKey.set(entry.key, { ...entry, result: 'unknown', summary: CLOSED_MIDWAY })
      }
    }
    return this.entries
  }

  append(entry: StandingLogEntry): void {
    const entries = this.all()
    appendFileSync(this.path(), `${JSON.stringify(entry)}\n`, { mode: 0o600 })
    entries.push(entry)
    this.lastByKey.set(entry.key, entry)
    this.onChange()
  }

  /** Where one action stands; null when it never began. */
  last(key: string): StandingLogEntry | null {
    this.all()
    return this.lastByKey.get(key) ?? null
  }

  /** Newest first. */
  read(instructionId: string, limit: number): StandingLogEntry[] {
    return this.all()
      .filter((entry) => entry.instructionId === instructionId)
      .slice(-limit)
      .toReversed()
  }

  /** How its runs ended, newest first. */
  runs(instructionId: string, limit: number): StandingLogEntry[] {
    return this.all()
      .filter((entry) => entry.instructionId === instructionId && entry.result === 'ended')
      .slice(-limit)
      .toReversed()
  }

  /** What these instructions did, newest first: each action once, where it stands now. */
  recent(instructionIds: ReadonlySet<string>, limit: number): StandingLogEntry[] {
    this.all()
    return [...this.lastByKey.values()]
      .filter(
        ({ instructionId, result }) =>
          instructionIds.has(instructionId) &&
          result !== 'read' &&
          result !== 'ended' &&
          result !== 'waiting'
      )
      .sort((a, b) => b.at - a.at)
      .slice(0, limit)
  }

  /** Actions done or asked for since `since`, each once. */
  actionsSince(instructionId: string, since: number): number {
    return new Set(
      this.all()
        .filter(
          (entry) =>
            entry.instructionId === instructionId &&
            (entry.result === 'started' || entry.result === 'waiting') &&
            entry.at >= since
        )
        .map((entry) => entry.key)
    ).size
  }

  /** Whether another run did this step for the same event, for the event whole or any item of it. */
  actedInAnotherRun(eventKey: string, runId: string): boolean {
    this.all()
    // Keys are JSON lists; an item only adds to the end of its event's.
    const start = eventKey.slice(0, -1)
    return [...this.lastByKey.values()].some(
      (entry) =>
        entry.runId !== runId &&
        entry.result !== 'failed' &&
        (entry.key === eventKey || entry.key.startsWith(`${start},`))
    )
  }

  /** What one run left on record, newest first. */
  ofRun(runId: string): StandingLogEntry[] {
    return this.all()
      .filter((entry) => entry.runId === runId)
      .toReversed()
  }

  /** What it told its owner or may have done that they haven't seen, oldest first. */
  unseen(): StandingLogEntry[] {
    this.all()
    const oldest = this.now() - STANDING_LIMITS.waitingDays * DAY_MS
    return [...this.lastByKey.values()].filter(
      ({ result, seen, at }) => (result === 'told' || result === 'unknown') && !seen && at >= oldest
    )
  }

  /** Every action still waiting for its owner, oldest first. */
  waiting(): StandingLogEntry[] {
    this.all()
    return [...this.lastByKey.values()].filter((entry) => entry.result === 'waiting')
  }
}
