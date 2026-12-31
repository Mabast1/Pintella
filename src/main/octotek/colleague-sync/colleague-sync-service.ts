import { randomUUID } from 'node:crypto'
import {
  colleagueSnapshotProblem,
  parseColleagueSnapshot,
  type ColleagueSnapshot
} from '../../../shared/octotek/colleague-sync-snapshot'
import type { SettingsSyncAccount } from '../settings-sync/settings-sync-service'
import { SyncPoll } from '../settings-sync/sync-poll'
import {
  getRemoteColleague,
  listRemoteColleagues,
  uploadRemoteColleague,
  type RemoteColleagueRecord
} from './colleague-sync-client'
import { planColleagueSync, type LocalColleague } from './colleague-sync-plan'
import {
  readColleagueSyncState,
  writeColleagueSyncState,
  type ColleagueSyncState
} from './colleague-sync-state'
import {
  colleagueSnapshotHash,
  ColleagueSyncStatusBoard,
  type ColleagueSyncDeps,
  type ColleagueSyncOutcome,
  type ColleagueSyncStatus
} from './colleague-sync-types'

const POLL_BASE_MS = 5 * 60_000
const POLL_MAX_MS = 60 * 60_000

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

export class OctotekColleagueSync {
  private state: ColleagueSyncState
  private running: Promise<ColleagueSyncOutcome> | null = null
  private rerun = false
  private readonly now: () => number
  private readonly loaded: Promise<void>
  private saving: Promise<void>
  // SOUL.md and skill edits don't announce themselves, so a backing-off check catches those.
  private readonly poll = new SyncPoll(() => this.sync(), POLL_BASE_MS, POLL_MAX_MS)
  private readonly board = new ColleagueSyncStatusBoard()
  private problems: { name: string; message: string }[] = []

  constructor(private readonly deps: ColleagueSyncDeps) {
    this.state = { links: [] }
    this.now = deps.now ?? Date.now
    this.loaded = readColleagueSyncState(deps.statePath).then((stored) => {
      this.state = stored
    })
    this.saving = this.loaded
  }

  stop(): void {
    this.poll.cancel()
  }

  getStatus(): ColleagueSyncStatus {
    return this.board.get()
  }

  onStatus(listener: (status: ColleagueSyncStatus) => void): () => void {
    return this.board.on(listener)
  }

  /** Overlapping calls coalesce into one rerun. */
  sync(): Promise<ColleagueSyncOutcome> {
    if (this.running) {
      this.rerun = true
      return this.running
    }
    this.running = (async () => {
      let outcome: ColleagueSyncOutcome
      do {
        this.rerun = false
        outcome = await this.syncOnce()
      } while (this.rerun)
      this.poll.settle(outcome)
      this.board.publish(outcome, this.now(), {
        colleagues: this.state.links.length,
        problems: this.problems,
        blocked: outcome === 'waiting' ? this.deps.host.notReadyReason?.() : undefined
      })
      return outcome
    })().finally(() => {
      this.running = null
    })
    return this.running
  }

  private async syncOnce(): Promise<ColleagueSyncOutcome> {
    await this.loaded
    this.problems = []
    if (!(await this.deps.isEnabled())) {
      return 'disabled'
    }
    if (!this.deps.host.ready()) {
      return 'waiting'
    }
    let account: SettingsSyncAccount | null
    try {
      account = await this.deps.getAccount()
    } catch (error) {
      this.deps.log?.('could not read the signed-in account', error)
      return 'failed'
    }
    if (!account) {
      return 'signed-out'
    }
    if (this.state.userId !== account.userId) {
      // Another account: its colleagues are matched afresh, by name.
      this.state = { userId: account.userId, links: [] }
      await this.save()
    }
    const signedIn = account
    try {
      const result = await signedIn.withAccessToken((token) => this.exchange(signedIn, token))
      return result ? result.value : 'reconnect-required'
    } catch (error) {
      this.deps.log?.('colleague sync failed', error)
      return 'failed'
    }
  }

  private problem(name: string, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error)
    this.problems = [...this.problems, { name, message }]
    this.deps.log?.(`colleague "${name}" could not sync: ${message}`)
  }

  private async readLocal(): Promise<{
    entries: LocalColleague[]
    snapshots: Map<string, ColleagueSnapshot>
    unreadable: Map<string, string>
  }> {
    const entries: LocalColleague[] = []
    const snapshots = new Map<string, ColleagueSnapshot>()
    const unreadable = new Map<string, string>()
    for (const { botId, name } of this.deps.host.list()) {
      try {
        const snapshot = await this.deps.host.read(botId)
        if (snapshot) {
          snapshots.set(botId, snapshot)
          entries.push({ botId, name, hash: colleagueSnapshotHash(snapshot) })
        }
      } catch (error) {
        // Left out of this pass only: its link stays, so it is never taken for removed.
        unreadable.set(botId, name)
        this.problem(name, error)
      }
    }
    return { entries, snapshots, unreadable }
  }

  private async exchange(
    account: SettingsSyncAccount,
    token: string
  ): Promise<ColleagueSyncOutcome> {
    const remote = await listRemoteColleagues(this.deps.fetch, account.endpoint, token)
    if (!remote) {
      return 'disabled'
    }
    const remoteById = new Map(remote.map((entry) => [entry.syncId, entry]))
    const local = await this.readLocal()
    const localById = new Map(local.entries.map((entry) => [entry.botId, entry]))
    const actions = planColleagueSync(
      local.entries,
      remote,
      this.state.links.filter((link) => !local.unreadable.has(link.botId))
    )
    const links = new Map(this.state.links.map((link) => [link.syncId, link]))
    const adopted = new Set<string>()
    let changed = false

    const fetchRecord = (syncId: string) =>
      getRemoteColleague(this.deps.fetch, account.endpoint, token, syncId)
    const linkTo = async (
      botId: string,
      syncId: string,
      updatedAt: number,
      remote?: ColleagueSnapshot
    ) => {
      const snapshot = await this.deps.host.read(botId)
      // A copy from an older build lacks the badge or account kept here: an empty hash sends it back once.
      const stale =
        remote !== undefined &&
        (snapshot?.roleShown !== remote.roleShown ||
          (remote.providerAccount === undefined && !!snapshot?.providerAccount))
      this.rerun ||= stale
      links.set(syncId, {
        botId,
        syncId,
        updatedAt,
        hash: snapshot && !stale ? colleagueSnapshotHash(snapshot) : ''
      })
    }
    const takeOn = async (record: RemoteColleagueRecord, botId: string | null) => {
      if (record.deleted) {
        if (botId) {
          await this.deps.host.remove(botId)
        }
        links.delete(record.syncId)
        changed = true
        return
      }
      const snapshot = parseColleagueSnapshot(record.data)
      if (!snapshot) {
        // A newer OctoTEK's colleague, or a damaged one: leave it for a later version.
        throw new Error(colleagueSnapshotProblem(record.data) ?? 'unsupported colleague')
      }
      const target = botId ?? (await this.deps.host.create(snapshot))
      if (botId) {
        await this.deps.host.apply(botId, snapshot)
      }
      // The hash is of what landed here, so a re-encoded picture doesn't send it straight back.
      await linkTo(target, record.syncId, record.updatedAt, snapshot)
      changed = true
    }
    const upload = async (botId: string, syncId: string, deleted: boolean) => {
      const snapshot = deleted ? null : local.snapshots.get(botId)
      if (!deleted && !snapshot) {
        return
      }
      const updatedAt = Math.max(this.now(), (remoteById.get(syncId)?.updatedAt ?? 0) + 1)
      const hash = snapshot ? colleagueSnapshotHash(snapshot) : ''
      const result = await uploadRemoteColleague(this.deps.fetch, account.endpoint, token, {
        syncId,
        updatedAt,
        deleted,
        hash,
        data: snapshot ? { ...snapshot } : null
      })
      if (result.status === 'stale') {
        await takeOn(result.current, deleted ? null : botId)
        return
      }
      if (deleted) {
        links.delete(syncId)
      } else {
        links.set(syncId, { botId, syncId, hash, updatedAt: result.colleague.updatedAt })
      }
      changed = true
    }

    for (const action of actions) {
      try {
        switch (action.kind) {
          case 'relink':
            links.set(action.syncId, {
              botId: action.botId,
              syncId: action.syncId,
              hash: localById.get(action.botId)?.hash ?? '',
              updatedAt: action.updatedAt
            })
            break
          case 'forget':
            links.delete(action.syncId)
            break
          case 'upload':
            await upload(action.botId, action.syncId, false)
            break
          case 'upload-delete':
            await upload(action.botId, action.syncId, true)
            break
          case 'apply':
          case 'delete-local': {
            const record = await fetchRecord(action.syncId)
            if (record) {
              await takeOn(record, action.botId)
            }
            break
          }
          case 'create': {
            const record = await fetchRecord(action.syncId)
            if (!record || record.deleted) {
              break
            }
            const snapshot = parseColleagueSnapshot(record.data)
            // First sync on this computer: a same-named colleague that isn't linked yet is this one.
            const twin = snapshot
              ? local.entries.find(
                  (entry) =>
                    !adopted.has(entry.botId) &&
                    ![...links.values()].some((link) => link.botId === entry.botId) &&
                    sameName(entry.name, snapshot.name)
                )
              : undefined
            if (twin) {
              adopted.add(twin.botId)
            } else if (
              snapshot &&
              [...local.unreadable.values()].some((name) => sameName(name, snapshot.name))
            ) {
              // Its twin here can't be read this pass; making another would duplicate it.
              break
            }
            await takeOn(record, twin?.botId ?? null)
            break
          }
          case 'publish':
            if (!adopted.has(action.botId)) {
              await upload(action.botId, randomUUID(), false)
            }
            break
        }
      } catch (error) {
        // One colleague failing never holds up the rest; it is retried on the next pass.
        const botId = 'botId' in action ? action.botId : null
        const name =
          (botId && localById.get(botId)?.name) ||
          ('syncId' in action ? `colleague ${action.syncId.slice(0, 8)}` : 'colleague')
        this.problem(name, error)
      }
    }

    this.state = { ...this.state, links: [...links.values()] }
    await this.save()
    return changed ? 'updated' : 'in-sync'
  }

  /** Writes in order, after the saved state is read, so an older write never lands last. */
  private save(): Promise<void> {
    const snapshot = this.state
    this.saving = this.saving
      .then(() => writeColleagueSyncState(this.deps.statePath, snapshot))
      .catch((error: unknown) => this.deps.log?.('could not save colleague sync state', error))
    return this.saving
  }
}
