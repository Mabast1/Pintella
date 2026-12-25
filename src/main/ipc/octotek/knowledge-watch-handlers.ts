// OctoTEK: IPC for watched folders and the live Google Drive search of the Knowledge page.
import { shell } from 'electron'
import type { KbResult } from '../../../shared/octotek/knowledge'
import { KB_NAME_MAX_LENGTH } from '../../../shared/octotek/knowledge-bridge'
import {
  isDriveFileUrl,
  isDriveId,
  type KbDriveFolderQuery
} from '../../../shared/octotek/knowledge-drive'
import type { KbWatchSource } from '../../../shared/octotek/knowledge-watch'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import { filePathArg, idArg, queryArg, scopeArg } from './knowledge-handler-args'

const MAX_TRAIL = 40
const INVALID: KbResult<never> = { ok: false, error: 'invalid_request' }

const watch = () => import('../../octotek/knowledge/watch/desktop-knowledge-watch')

const drive = () => import('../../google/google-drive-gateway')

async function driveAnswer<T>(ask: () => Promise<T>): Promise<KbResult<T>> {
  const { DriveGatewayError } = await import('../../google/google-drive-gateway-call')
  try {
    return { ok: true, value: await ask() }
  } catch (error) {
    if (error instanceof DriveGatewayError) {
      return { ok: false, error: error.code === 'refused' ? 'drive_refused' : error.code }
    }
    throw error
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const driveIdArg = (value: unknown): string | null =>
  typeof value === 'string' && isDriveId(value) ? value : null

function watchSourceArg(value: unknown): KbWatchSource | null {
  if (!isRecord(value)) {
    return null
  }
  if (value.kind === 'folder') {
    const path = filePathArg(value.path)
    return path ? { kind: 'folder', path } : null
  }
  const folderId = driveIdArg(value.folderId)
  if (
    value.kind !== 'drive' ||
    !folderId ||
    typeof value.account !== 'string' ||
    !Array.isArray(value.trail) ||
    value.trail.length > MAX_TRAIL
  ) {
    return null
  }
  const trail = value.trail.flatMap((step: unknown) => {
    const id = isRecord(step) ? driveIdArg(step.id) : null
    return id && isRecord(step) && typeof step.name === 'string'
      ? [{ id, name: step.name.slice(0, KB_NAME_MAX_LENGTH) }]
      : []
  })
  return trail.length === value.trail.length
    ? { kind: 'drive', folderId, account: value.account, trail }
    : null
}

function folderQueryArg(value: unknown): KbDriveFolderQuery | null {
  if (!isRecord(value)) {
    return null
  }
  if ('text' in value) {
    const text = queryArg(value.text)
    return text ? { text } : null
  }
  const parentId = driveIdArg(value.parentId)
  return parentId || value.parentId === null ? { parentId } : null
}

export function registerOctotekKnowledgeWatchHandlers(ipc: IpcHandleRegistrar): void {
  ipc.handle(
    'octotekKnowledge:watchPreview',
    async (_event, scopeValue: unknown, targetValue: unknown, sourceValue: unknown) => {
      const scope = scopeArg(scopeValue)
      const targetId = idArg(targetValue)
      const source = watchSourceArg(sourceValue)
      return scope && targetId && source
        ? (await watch()).previewWatch(scope, targetId, source)
        : INVALID
    }
  )
  ipc.handle(
    'octotekKnowledge:watchAdd',
    async (_event, scopeValue: unknown, targetValue: unknown, sourceValue: unknown) => {
      const scope = scopeArg(scopeValue)
      const targetId = idArg(targetValue)
      const source = watchSourceArg(sourceValue)
      return scope && targetId && source
        ? (await watch()).addWatch(scope, targetId, source)
        : INVALID
    }
  )
  ipc.handle('octotekKnowledge:watchedFolders', async () => (await watch()).watchedFolders())
  ipc.handle('octotekKnowledge:watchPause', async (_event, value: unknown, paused: unknown) => {
    const id = idArg(value)
    if (id && typeof paused === 'boolean') {
      await (await watch()).pauseWatch(id, paused)
    }
  })
  ipc.handle('octotekKnowledge:watchCheck', async (_event, value: unknown, answer: unknown) => {
    const id = idArg(value)
    if (id) {
      const removal = answer === 'remove' || answer === 'keep' ? answer : null
      await (await watch()).checkWatch(id, removal)
    }
  })
  ipc.handle('octotekKnowledge:watchRemove', async (_event, value: unknown) => {
    const id = idArg(value)
    if (id) {
      await (await watch()).removeWatch(id)
    }
  })
  ipc.handle('octotekKnowledge:driveSearch', async (_event, value: unknown) => {
    const query = queryArg(value)
    return query ? driveAnswer(async () => (await drive()).searchDriveLive(query)) : INVALID
  })
  ipc.handle('octotekKnowledge:driveFolders', async (_event, value: unknown) => {
    const query = folderQueryArg(value)
    return query ? driveAnswer(async () => (await drive()).listDriveFolders(query)) : INVALID
  })
  ipc.handle('octotekKnowledge:openDriveFile', async (_event, value: unknown) => {
    if (typeof value !== 'string' || !(isDriveFileUrl(value) || isGoogleConsoleUrl(value))) {
      return false
    }
    await shell.openExternal(value)
    return true
  })
}

/** The page that turns the Drive gateway on, as `gateway_off` names it. */
function isGoogleConsoleUrl(value: string): boolean {
  return value.startsWith('https://console.cloud.google.com/apis/library/')
}
