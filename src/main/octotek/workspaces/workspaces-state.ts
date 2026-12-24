import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  normalizeOctotekWorkspaces,
  type OctotekWorkspace
} from '../../../shared/octotek/workspaces'

/** What this computer remembers for one signed-in account. */
export type WorkspacesAccountState = {
  /** The workspace the person chose here; null means Personal. */
  activeWorkspaceId: string | null
  /** The last list the service sent, so the switcher shows at once and offline. */
  workspaces: OctotekWorkspace[]
  loadedAt: number | null
}

/** Keyed by account id, so one account's choice is never used for another. */
export type WorkspacesState = Map<string, WorkspacesAccountState>

export const WORKSPACES_STATE_FILE = 'octotek-workspaces.json'

export function workspacesStatePath(userDataPath: string): string {
  return join(userDataPath, WORKSPACES_STATE_FILE)
}

export function emptyWorkspacesAccountState(): WorkspacesAccountState {
  return { activeWorkspaceId: null, workspaces: [], loadedAt: null }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export async function readWorkspacesState(path: string): Promise<WorkspacesState> {
  const accounts: WorkspacesState = new Map()
  try {
    const raw: unknown = JSON.parse(await readFile(path, 'utf8'))
    const stored = isRecord(raw) && isRecord(raw.accounts) ? raw.accounts : {}
    for (const [userId, value] of Object.entries(stored)) {
      if (!isRecord(value)) {
        continue
      }
      const loadedAt =
        typeof value.loadedAt === 'number' && Number.isFinite(value.loadedAt)
          ? value.loadedAt
          : null
      accounts.set(userId, {
        activeWorkspaceId:
          typeof value.activeWorkspaceId === 'string' ? value.activeWorkspaceId : null,
        workspaces: loadedAt === null ? [] : normalizeOctotekWorkspaces(value.workspaces, userId),
        loadedAt
      })
    }
  } catch {
    return new Map()
  }
  return accounts
}

export async function writeWorkspacesState(path: string, state: WorkspacesState): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temp = `${path}.tmp`
  await writeFile(temp, `${JSON.stringify({ accounts: Object.fromEntries(state) }, null, 2)}\n`, {
    mode: 0o600
  })
  await rename(temp, path)
}
