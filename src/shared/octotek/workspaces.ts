// OctoTEK: the workspace (Personal or a company) a person is working in on this computer.
// Separate from upstream's cloud.activeOrgId, which stays Personal and is never changed here.

export const OCTOTEK_WORKSPACES_STATUS_CHANGED_CHANNEL = 'octotekWorkspaces:statusChanged'
export const OCTOTEK_WORKSPACES_IPC_CHANNELS = [
  'octotekWorkspaces:status',
  'octotekWorkspaces:refresh',
  'octotekWorkspaces:select',
  'octotekWorkspaces:openConsole'
] as const

export type OctotekWorkspaceKind = 'personal' | 'team'
export type OctotekWorkspaceRole = 'owner' | 'admin' | 'member' | 'guest'
export type OctotekWorkspaceStatus = 'active' | 'suspended' | 'scheduled_deletion'

export type OctotekWorkspace = {
  id: string
  kind: OctotekWorkspaceKind
  name: string
  /** Web address part of the company console; null for Personal. */
  slug: string | null
  /** The signed-in person's own role in it. */
  role: OctotekWorkspaceRole
  status: OctotekWorkspaceStatus
  planName: string
}

export type OctotekWorkspacesOutcome =
  | 'loaded'
  | 'signed-out'
  | 'reconnect-required'
  | 'unavailable'
  | 'failed'

export type OctotekWorkspaceFallbackReason = 'not-found' | 'not-active'

export type OctotekWorkspacesStatus = {
  /** False when this build has no OctoTEK sign-in or the service has workspaces turned off. */
  available: boolean
  signedIn: boolean
  loading: boolean
  /** How the last load ended; null before the first one finishes. */
  outcome: OctotekWorkspacesOutcome | null
  /** Personal first, then companies by name. Empty when signed out or not available. */
  workspaces: OctotekWorkspace[]
  activeWorkspaceId: string | null
  activeWorkspace: OctotekWorkspace | null
  /** When the list last came from the service (epoch ms), also for a list shown from this computer's copy. */
  lastLoadedAt: number | null
  /** Set once after the chosen workspace could not be kept and Personal took its place. */
  fallback?: { name: string | null; reason: OctotekWorkspaceFallbackReason }
  problem?: 'failed' | 'reconnect-required'
}

const CONSOLE_SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isKind = (value: unknown): value is OctotekWorkspaceKind =>
  value === 'personal' || value === 'team'
const isRole = (value: unknown): value is OctotekWorkspaceRole =>
  value === 'owner' || value === 'admin' || value === 'member' || value === 'guest'
const isStatus = (value: unknown): value is OctotekWorkspaceStatus =>
  value === 'active' || value === 'suspended' || value === 'scheduled_deletion'

function readWorkspace(value: unknown): OctotekWorkspace | null {
  if (!isRecord(value)) {
    return null
  }
  const { id, kind, name, slug, role, status, planName } = value
  if (
    typeof id !== 'string' ||
    id === '' ||
    typeof name !== 'string' ||
    name.trim() === '' ||
    !isKind(kind) ||
    !isRole(role) ||
    !isStatus(status)
  ) {
    return null
  }
  return {
    id,
    kind,
    name: name.trim(),
    slug: kind === 'team' && typeof slug === 'string' && slug !== '' ? slug : null,
    role,
    status,
    planName: typeof planName === 'string' ? planName : ''
  }
}

/** A person's Personal space has their own account id. */
function personalWorkspace(userId: string): OctotekWorkspace {
  return {
    id: userId,
    kind: 'personal',
    name: 'Personal',
    slug: null,
    role: 'owner',
    status: 'active',
    planName: ''
  }
}

/**
 * The service's list as the app shows it: malformed rows dropped, one Personal entry first
 * (made up here when the service sent none), then companies by name.
 */
export function normalizeOctotekWorkspaces(list: unknown, userId: string): OctotekWorkspace[] {
  const rows = Array.isArray(list) ? list : []
  const seen = new Set<string>()
  const teams: OctotekWorkspace[] = []
  let personal: OctotekWorkspace | null = null
  for (const value of rows) {
    const workspace = readWorkspace(value)
    if (!workspace || seen.has(workspace.id)) {
      continue
    }
    if (workspace.kind === 'personal') {
      // Only the person's own Personal space counts; a second one is never theirs.
      if (!personal && workspace.id === userId) {
        seen.add(workspace.id)
        personal = workspace
      }
      continue
    }
    if (workspace.id === userId) {
      continue
    }
    seen.add(workspace.id)
    teams.push(workspace)
  }
  teams.sort((a, b) => {
    const left = a.name.toLowerCase()
    const right = b.name.toLowerCase()
    return left < right ? -1 : left > right ? 1 : a.id < b.id ? -1 : 1
  })
  return [personal ?? personalWorkspace(userId), ...teams]
}

export type OctotekActiveWorkspace = {
  activeWorkspaceId: string | null
  activeWorkspace: OctotekWorkspace | null
  /** Why the saved choice was dropped for Personal; null when it was kept or nothing was chosen. */
  fallback: { workspaceId: string; reason: OctotekWorkspaceFallbackReason } | null
}

/** Keeps the saved choice only while the person still belongs to it and it is active; otherwise Personal. */
export function reconcileActiveWorkspace(
  savedId: string | null,
  list: readonly OctotekWorkspace[]
): OctotekActiveWorkspace {
  const personal = list.find((workspace) => workspace.kind === 'personal') ?? null
  const backToPersonal = (
    fallback: OctotekActiveWorkspace['fallback']
  ): OctotekActiveWorkspace => ({
    activeWorkspaceId: personal?.id ?? null,
    activeWorkspace: personal,
    fallback
  })
  if (savedId === null || savedId === personal?.id) {
    return backToPersonal(null)
  }
  const saved = list.find((workspace) => workspace.id === savedId)
  if (!saved) {
    return backToPersonal({ workspaceId: savedId, reason: 'not-found' })
  }
  if (saved.status !== 'active') {
    return backToPersonal({ workspaceId: savedId, reason: 'not-active' })
  }
  return { activeWorkspaceId: saved.id, activeWorkspace: saved, fallback: null }
}

/** Whether a workspace may be switched to. */
export function canSelectOctotekWorkspace(workspace: OctotekWorkspace): boolean {
  return workspace.kind === 'personal' || workspace.status === 'active'
}

/** The company console path for owners and admins, or null when this person has none to open. */
export function octotekWorkspaceConsolePath(workspace: OctotekWorkspace): string | null {
  if (
    workspace.kind !== 'team' ||
    (workspace.role !== 'owner' && workspace.role !== 'admin') ||
    workspace.slug === null ||
    !CONSOLE_SLUG.test(workspace.slug)
  ) {
    return null
  }
  return `/company/${workspace.slug}`
}

export function hasOctotekTeamWorkspace(status: OctotekWorkspacesStatus | null): boolean {
  return (
    status !== null &&
    status.available &&
    status.signedIn &&
    status.workspaces.some((workspace) => workspace.kind === 'team')
  )
}
