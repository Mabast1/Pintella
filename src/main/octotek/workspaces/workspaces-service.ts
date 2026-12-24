import {
  canSelectOctotekWorkspace,
  normalizeOctotekWorkspaces,
  octotekWorkspaceConsolePath,
  reconcileActiveWorkspace,
  type OctotekWorkspace,
  type OctotekWorkspacesOutcome,
  type OctotekWorkspacesStatus
} from '../../../shared/octotek/workspaces'
import {
  downloadWorkspaces,
  WorkspacesRequestError,
  type WorkspacesFetch
} from './workspaces-client'
import {
  emptyWorkspacesAccountState,
  readWorkspacesState,
  writeWorkspacesState,
  type WorkspacesAccountState,
  type WorkspacesState
} from './workspaces-state'

/** The signed-in OctoTEK account, or null when signed out or sign-in is not OctoTEK's. */
export type WorkspacesAccount = {
  userId: string
  apiBaseUrl: string
  /** Runs with a fresh access token; resolves null when the person must sign in again. */
  withAccessToken<T>(operation: (accessToken: string) => Promise<T>): Promise<{ value: T } | null>
}

export type WorkspacesDeps = {
  statePath: string
  fetch: WorkspacesFetch
  getAccount(): Promise<WorkspacesAccount | null>
  openExternal(url: string): Promise<void>
  now?: () => number
  log?: (message: string, error?: unknown) => void
}

const REFRESH_GAP_MS = 10 * 60_000

export class OctotekWorkspaces {
  private userId: string | null = null
  private apiBaseUrl: string | null = null
  private account: WorkspacesAccountState = emptyWorkspacesAccountState()
  private outcome: OctotekWorkspacesOutcome | null = null
  private fallback: OctotekWorkspacesStatus['fallback']
  private lastAttemptAt: number | null = null
  private running: Promise<void> | null = null
  private file: WorkspacesState = new Map()
  private readonly loaded: Promise<void>
  private saving: Promise<void>
  private adopting: Promise<unknown> = Promise.resolve()
  private readonly listeners = new Set<(status: OctotekWorkspacesStatus) => void>()
  private readonly now: () => number

  constructor(private readonly deps: WorkspacesDeps) {
    this.now = deps.now ?? Date.now
    this.loaded = readWorkspacesState(deps.statePath).then((file) => {
      this.file = file
    })
    this.saving = this.loaded
  }

  onStatus(listener: (status: OctotekWorkspacesStatus) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** What this computer knows now; starts a load when the account changed or the list is old. */
  async getStatus(): Promise<OctotekWorkspacesStatus> {
    const account = await this.adopt()
    const due =
      this.lastAttemptAt === null || Math.abs(this.now() - this.lastAttemptAt) >= REFRESH_GAP_MS
    if (account && due && !this.running) {
      void this.refresh()
    }
    return this.status()
  }

  /** Loads the list from the service. Overlapping calls share one load; never rejects. */
  async refresh(): Promise<OctotekWorkspacesStatus> {
    if (!this.running) {
      this.running = this.load()
        .catch((error: unknown) => this.deps.log?.('could not load workspaces', error))
        .finally(() => {
          this.running = null
          this.emit()
          if (this.userId !== null && this.lastAttemptAt === null) {
            // The account changed during the load, so its own list is still to come.
            void this.refresh()
          }
        })
      this.emit()
    }
    await this.running
    return this.status()
  }

  async select(workspaceId: string): Promise<OctotekWorkspacesStatus> {
    const account = await this.adopt()
    const target = this.workspaces().find((workspace) => workspace.id === workspaceId)
    if (
      !account ||
      this.outcome === 'unavailable' ||
      !target ||
      !canSelectOctotekWorkspace(target)
    ) {
      return this.status()
    }
    const before = this.account
    this.account = { ...before, activeWorkspaceId: target.id }
    if (await this.save()) {
      this.fallback = undefined
    } else if (this.userId === account.userId) {
      // Not saved, so it would not survive a restart: keep the earlier choice.
      this.account = { ...this.account, activeWorkspaceId: before.activeWorkspaceId }
      this.file.set(account.userId, this.account)
    }
    this.emit()
    return this.status()
  }

  /** Opens a company's web console, for its owners and admins only. */
  async openConsole(workspaceId: string, page?: 'groups'): Promise<boolean> {
    await this.adopt()
    const target = this.workspaces().find((workspace) => workspace.id === workspaceId)
    const home = target ? octotekWorkspaceConsolePath(target) : null
    const path = home && page ? `${home}/${page}` : home
    if (!path || !this.apiBaseUrl) {
      return false
    }
    let url: URL
    try {
      url = new URL(path, `${this.apiBaseUrl}/`)
    } catch {
      return false
    }
    // Plain http only reaches a service on this computer, for local development.
    const local = ['localhost', '127.0.0.1'].includes(url.hostname)
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
      return false
    }
    try {
      await this.deps.openExternal(url.toString())
      return true
    } catch (error) {
      this.deps.log?.('could not open the company console', error)
      return false
    }
  }

  private status(): OctotekWorkspacesStatus {
    const signedIn = this.userId !== null
    const available = this.outcome !== 'unavailable'
    const workspaces = signedIn && available ? this.workspaces() : []
    const active = reconcileActiveWorkspace(this.account.activeWorkspaceId, workspaces)
    return {
      available,
      signedIn,
      loading: this.running !== null,
      outcome: this.outcome,
      workspaces,
      activeWorkspaceId: active.activeWorkspaceId,
      activeWorkspace: active.activeWorkspace,
      lastLoadedAt: this.account.loadedAt,
      ...(this.fallback ? { fallback: this.fallback } : {}),
      ...(this.outcome === 'failed' || this.outcome === 'reconnect-required'
        ? { problem: this.outcome }
        : {})
    }
  }

  /** Always starts with Personal, also before the first load and offline. */
  private workspaces(): OctotekWorkspace[] {
    return this.userId === null
      ? []
      : normalizeOctotekWorkspaces(this.account.workspaces, this.userId)
  }

  /** Follows the signed-in account: another account never sees this one's list or choice. */
  private adopt(): Promise<WorkspacesAccount | null> {
    // One at a time, so an older account lookup never lands after a newer one.
    const next = this.adopting.then(() => this.adoptOnce())
    this.adopting = next.catch(() => undefined)
    return next
  }

  private async adoptOnce(): Promise<WorkspacesAccount | null> {
    let account: WorkspacesAccount | null = null
    try {
      account = await this.deps.getAccount()
    } catch (error) {
      this.deps.log?.('could not read the signed-in account', error)
    }
    await this.loaded
    const userId = account?.userId ?? null
    this.apiBaseUrl = account?.apiBaseUrl ?? null
    if (userId !== this.userId) {
      this.userId = userId
      this.account = (userId && this.file.get(userId)) || emptyWorkspacesAccountState()
      this.outcome = userId ? null : 'signed-out'
      this.fallback = undefined
      this.lastAttemptAt = null
      this.emit()
    }
    return account
  }

  private async load(): Promise<void> {
    const account = await this.adopt()
    if (!account) {
      return
    }
    this.lastAttemptAt = this.now()
    let outcome: OctotekWorkspacesOutcome
    let list: unknown
    try {
      const result = await account.withAccessToken((token) =>
        downloadWorkspaces(this.deps.fetch, account.apiBaseUrl, token)
      )
      outcome = result ? 'loaded' : 'reconnect-required'
      list = result?.value
    } catch (error) {
      if (error instanceof WorkspacesRequestError && error.statusCode === 404) {
        outcome = 'unavailable'
      } else {
        this.deps.log?.('could not load workspaces', error)
        outcome = 'failed'
      }
    }
    if (this.userId !== account.userId) {
      // Another account signed in meanwhile: this answer is not theirs.
      return
    }
    this.outcome = outcome
    if (outcome === 'unavailable') {
      // The choice is kept for when workspaces come back; the old list is not shown meanwhile.
      this.account = { ...this.account, workspaces: [], loadedAt: null }
      await this.save()
      return
    }
    if (outcome !== 'loaded') {
      return
    }
    const workspaces = normalizeOctotekWorkspaces(list, account.userId)
    const active = reconcileActiveWorkspace(this.account.activeWorkspaceId, workspaces)
    if (active.fallback) {
      const lost = active.fallback
      const before = this.account.workspaces.find((workspace) => workspace.id === lost.workspaceId)
      const now = workspaces.find((workspace) => workspace.id === lost.workspaceId)
      // Kept until the next choice, so the notice is still there when Settings opens later.
      this.fallback = { name: now?.name ?? before?.name ?? null, reason: lost.reason }
    }
    this.account = {
      activeWorkspaceId: active.activeWorkspaceId,
      workspaces,
      loadedAt: this.now()
    }
    await this.save()
  }

  /** Writes in order, after the saved state is read, so an older write never lands last. */
  private save(): Promise<boolean> {
    if (this.userId !== null) {
      this.file.set(this.userId, this.account)
    }
    const snapshot = new Map(this.file)
    const written = this.saving
      .then(() => writeWorkspacesState(this.deps.statePath, snapshot))
      .then(
        () => true,
        (error: unknown) => {
          this.deps.log?.('could not save workspaces state', error)
          return false
        }
      )
    this.saving = written.then(() => undefined)
    return written
  }

  private emit(): void {
    const status = this.status()
    for (const listener of this.listeners) {
      listener(status)
    }
  }
}
