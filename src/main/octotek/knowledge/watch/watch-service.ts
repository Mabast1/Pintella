// OctoTEK: the watched folders of this computer: checks them one after the other, every few minutes.
// Folders in Google Drive are checked less often, because every look costs requests.
// Sync apps and network drives do not report changes reliably, so folders are looked through instead.
import { randomUUID } from 'node:crypto'
import type { KbResult } from '../../../../shared/octotek/knowledge'
import {
  KB_WATCH_MAX_FOLDERS,
  KB_WATCH_TOO_MANY,
  type KbWatchedFolder,
  type KbWatchState
} from '../../../../shared/octotek/knowledge-watch'
import { ImportSourceError } from '../import-folder-source'
import { newLive, type Live } from './watch-live'
import { runWatchPass, type WatchPassInput } from './watch-pass'
import { countFiles, overlap, viewOf, type NewWatch, type WatchDeps } from './watch-record'
import { emptyWatchScan } from './watch-scan'
import { emptyWatchIndex, type WatchRecord } from './watch-state'

export const WATCH_EVERY_MS = 5 * 60_000
export const DRIVE_EVERY_MS = 30 * 60_000
export const WATCH_AGAIN_MS = 75_000
/** A folder that takes long to look through is looked through less often. */
const SCAN_COST_FACTOR = 30

export class KnowledgeWatchService {
  private records: WatchRecord[] = []
  private readonly live = new Map<string, Live>()
  private loaded: Promise<void> | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private working: Promise<void> | null = null
  private closed = false
  private readonly now: () => number

  constructor(private readonly deps: WatchDeps) {
    this.now = deps.now ?? Date.now
  }

  load(): Promise<void> {
    this.loaded ??= (async () => {
      this.records = await this.deps.store.readFolders()
      for (const record of this.records) {
        const live = newLive()
        live.state = record.ending ? 'ending' : record.paused ? 'paused' : 'pending'
        live.files = countFiles(await this.deps.store.readIndex(record.id))
        this.live.set(record.id, live)
      }
    })()
    return this.loaded
  }

  async start(): Promise<void> {
    await this.load()
    this.schedule()
  }

  close(): void {
    this.closed = true
    if (this.timer) {
      clearTimeout(this.timer)
    }
  }

  /** The folders of the signed-in person; another account's stay hidden and untouched. */
  async list(): Promise<KbWatchedFolder[]> {
    await this.load()
    const userId = await this.deps.userId()
    return this.records
      .filter((record) => record.userId === userId)
      .map((record) => viewOf(record, this.live.get(record.id) ?? newLive()))
  }

  /** Why a folder cannot be watched, or null when it can. */
  async refusal(
    place: Pick<WatchRecord, 'path' | 'drive'>,
    orgId: string,
    userId: string
  ): Promise<string | null> {
    await this.load()
    // The same file reaching Knowledge twice would be sent, moved and removed twice.
    const refusals = this.records
      .filter((record) => record.userId === userId && record.orgId === orgId)
      .map((record) => overlap(record, place))
    return (
      refusals.find((refusal) => refusal !== null) ??
      (this.records.length >= KB_WATCH_MAX_FOLDERS ? KB_WATCH_TOO_MANY : null)
    )
  }

  async add(folder: NewWatch): Promise<KbResult<KbWatchedFolder>> {
    const refusal = await this.refusal(folder, folder.orgId, folder.userId)
    if (refusal) {
      return { ok: false, error: refusal }
    }
    const record: WatchRecord = {
      ...folder,
      id: randomUUID(),
      paused: false,
      lastCheckedAt: null,
      lastChangedAt: null
    }
    await this.deps.store.writeIndex(record.id, emptyWatchIndex())
    this.records.push(record)
    const live = newLive()
    this.live.set(record.id, live)
    await this.saveRecords()
    this.schedule()
    return { ok: true, value: viewOf(record, live) }
  }

  /**
   * Stops watching. Files from this computer stay in Knowledge. Files pulled from Google Drive leave
   * it, because Google does not let an app keep them after the connection ends.
   */
  async remove(id: string): Promise<void> {
    await this.load()
    const record = this.records.find((candidate) => candidate.id === id)
    const live = this.live.get(id)
    if (record?.drive && live && !(record.ending && live.state === 'error')) {
      record.ending = true
      record.paused = false
      live.state = 'ending'
      live.error = null
      live.dueAt = 0
      await this.saveRecords()
      this.schedule()
      return
    }
    await this.forget(id)
  }

  private async forget(id: string): Promise<void> {
    this.records = this.records.filter((record) => record.id !== id)
    this.live.delete(id)
    await this.saveRecords()
    // A check that is still running writes the index once more before it stops.
    void Promise.resolve(this.working)
      .then(() => this.deps.store.removeIndex(id))
      .catch((error: unknown) => console.warn('[octotek-knowledge] index not removed', error))
  }

  async setPaused(id: string, paused: boolean): Promise<void> {
    await this.load()
    const record = this.records.find((candidate) => candidate.id === id)
    const live = this.live.get(id)
    if (record && live && !record.ending) {
      record.paused = paused
      live.state = paused ? 'paused' : 'pending'
      live.error = null
      live.progress = null
      live.dueAt = 0
      await this.saveRecords()
      this.schedule()
    }
  }

  async checkNow(id: string, removal: WatchPassInput['removal'] = null): Promise<void> {
    await this.load()
    const live = this.live.get(id)
    const record = this.records.find((candidate) => candidate.id === id)
    if (live && record && !record.paused) {
      live.dueAt = 0
      live.retry = true
      live.removal = removal ?? live.removal
      if (!live.running) {
        live.state = record.ending ? 'ending' : 'pending'
      }
      this.schedule()
    }
  }

  /** Checks every folder that is due, one at a time. */
  runDue(): Promise<void> {
    this.working ??= (async () => {
      // `working` must be set before this ends, also when nothing is due.
      await this.load()
      try {
        for (let next = this.nextDue(); next && !this.closed; next = this.nextDue()) {
          await this.check(next)
        }
      } finally {
        this.working = null
        this.schedule()
      }
    })()
    return this.working
  }

  private nextDue(): WatchRecord | null {
    const now = this.now()
    return (
      this.records.find(
        (record) => !record.paused && (this.live.get(record.id)?.dueAt ?? Infinity) <= now
      ) ?? null
    )
  }

  private schedule(): void {
    if (this.closed || this.working) {
      return
    }
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    const due = this.records
      .filter((record) => !record.paused)
      .map((record) => this.live.get(record.id)?.dueAt ?? Infinity)
    const at = Math.min(...due)
    if (Number.isFinite(at)) {
      this.timer = setTimeout(() => void this.runDue(), Math.max(0, at - this.now()))
      this.timer.unref?.()
    }
  }

  private async check(record: WatchRecord): Promise<void> {
    const live = this.live.get(record.id)
    if (!live) {
      return
    }
    const startedAt = this.now()
    const every = record.drive ? DRIVE_EVERY_MS : WATCH_EVERY_MS
    const settle = (state: KbWatchState, error: string | null = null, wait = every) => {
      live.running = false
      live.progress = null
      // A pause or an answer that came meanwhile wins.
      if (live.state === during) {
        live.state = state
        live.error = error
      }
      if (live.dueAt === Infinity) {
        live.dueAt = this.now() + wait
      }
    }
    const ending = record.ending === true
    const during: KbWatchState = ending ? 'ending' : 'checking'
    live.running = true
    live.state = during
    live.dueAt = Infinity
    try {
      if ((await this.deps.userId()) !== record.userId) {
        settle('signed_out')
        return
      }
      const index = await this.deps.store.readIndex(record.id)
      const scan = ending ? emptyWatchScan() : await this.deps.scan(record, index)
      const scanMs = this.now() - startedAt
      if (!scan) {
        settle('folder_missing')
        return
      }
      const { removal, retry } = live
      live.retry = false
      live.removal = null
      const stopped = (): boolean =>
        this.closed ||
        record.paused ||
        (record.ending === true) !== ending ||
        !this.records.some((other) => other.id === record.id)
      const result = await runWatchPass({
        record,
        index,
        scan,
        calls: this.deps.callsFor(record),
        read: (file) => this.deps.read(record, file),
        removal,
        ending,
        retryLeftOut: retry,
        now: this.now,
        stopped,
        onProgress: (progress) => {
          live.progress = progress
          live.files = countFiles(index)
        },
        save: () => this.deps.store.writeIndex(record.id, index)
      })
      live.files = countFiles(index)
      live.linkFiles = scan.linkFiles
      live.problems = [...scan.problems, ...result.problems]
      live.removalCount = result.held
      record.lastCheckedAt = this.now()
      if (result.changed > 0) {
        record.lastChangedAt = this.now()
      }
      if (!stopped()) {
        await this.saveRecords()
      }
      if (ending && !result.error && countFiles(index) === 0) {
        await this.forget(record.id)
        return
      }
      const usual = Math.max(every, scanMs * SCAN_COST_FACTOR)
      if (result.targetGone) {
        settle('target_gone')
      } else if (result.error) {
        settle('error', result.error)
      } else if (ending) {
        settle('error', result.problems.at(-1)?.reason ?? 'server_error')
      } else {
        settle(
          result.held > 0 ? 'confirm_removal' : 'current',
          null,
          result.again ? WATCH_AGAIN_MS : usual
        )
      }
    } catch (error) {
      console.warn('[octotek-knowledge] a watched folder could not be checked', error)
      settle('error', error instanceof ImportSourceError ? error.code : 'server_error')
    }
  }

  private saveRecords(): Promise<void> {
    return this.deps.store.writeFolders(this.records)
  }
}
