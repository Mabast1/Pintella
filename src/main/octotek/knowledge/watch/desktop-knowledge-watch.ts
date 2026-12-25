// OctoTEK: watched folders for the signed-in person, on this desktop.
import { realpath } from 'node:fs'
import { promisify } from 'node:util'
import { basename, join, parse, resolve } from 'node:path'
import { app } from 'electron'
import type { KbResult } from '../../../../shared/octotek/knowledge'
import type { KbImportEntry } from '../../../../shared/octotek/knowledge-imports'
import {
  kbWatchProvider,
  type KbWatchedFolder,
  type KbWatchPreview,
  type KbWatchSource
} from '../../../../shared/octotek/knowledge-watch'
import { currentAccount } from '../../workspaces/desktop-workspaces'
import { connect, getKnowledgeStatus, type KnowledgeScope } from '../desktop-knowledge'
import { planImportOf } from '../desktop-knowledge-imports'
import { ImportSourceError } from '../import-folder-source'
import { knowledgeApi } from '../knowledge-client'
import {
  DRIVE_ROOT_NAME,
  driveFolderWay,
  readDriveFile,
  scanDriveFolder
} from './watch-drive-source'
import { readWatchedFile } from './watch-file-reader'
import type { WatchPassInput } from './watch-pass'
import type { NewWatch } from './watch-record'
import { scanWatchedFolder } from './watch-scan'
import { KnowledgeWatchService } from './watch-service'
import { emptyWatchIndex, WatchStore } from './watch-state'

const WATCH_STATE_FOLDER = 'octotek-knowledge-watch'
// Not the native variant: that one turns a Windows drive letter of a sync app into another path.
const realPathOf = promisify(realpath)
const fail = <T>(error: string): KbResult<T> => ({ ok: false, error })

let service: KnowledgeWatchService | null = null

function watches(): KnowledgeWatchService {
  service ??= new KnowledgeWatchService({
    store: new WatchStore(join(app.getPath('userData'), WATCH_STATE_FOLDER)),
    userId: async () => (await currentAccount())?.userId ?? null,
    callsFor: (record) => (operation) =>
      connect(
        record.scope,
        (connection) => operation(knowledgeApi(connection)),
        record.orgId,
        record.userId
      ),
    scan: (record, index) =>
      record.drive ? scanDriveFolder(record.drive, index) : scanWatchedFolder(record.path),
    read: (record, file) =>
      record.drive ? readDriveFile(record.drive, file) : readWatchedFile(record.path, file)
  })
  return service
}

export const startKnowledgeWatch = (): Promise<void> => watches().start()

export const watchedFolders = (): Promise<KbWatchedFolder[]> => watches().list()

type Place = Pick<NewWatch, 'path' | 'name' | 'drive'>

/** What a source is called and where it is; Drive is asked for both, never the page. */
async function placeOf(source: KbWatchSource): Promise<Place | null> {
  if (source.kind === 'folder') {
    const picked = resolve(source.path)
    // Two ways to one folder must not become two watched folders.
    const path = await realPathOf(picked).catch(() => picked)
    const name = basename(path) || parse(path).root.replace(/[\\/:]+/g, '') || 'Folder'
    return { path, name: name.normalize('NFC') }
  }
  const { folderId, account } = source
  const way = await driveFolderWay({ folderId, account })
  return (
    way && {
      path: [DRIVE_ROOT_NAME, ...way.map((step) => step.name)].join(' / '),
      name: way.at(-1)!.name,
      drive: { folderId, account, trail: way.slice(0, -1).map((step) => step.id) }
    }
  )
}

/** The account, organization and place of a new watched folder, or why it cannot be one. */
async function prepare(
  scope: KnowledgeScope,
  source: KbWatchSource
): Promise<KbResult<Place & { userId: string; orgId: string; orgName: string | null }>> {
  const account = await currentAccount()
  const status = await getKnowledgeStatus(scope)
  if (!account || !status.orgId) {
    return fail('not_signed_in')
  }
  const place = await placeOf(source)
  if (!place) {
    return fail('drive_folder_gone')
  }
  const refusal = await watches().refusal(place, status.orgId, account.userId)
  return refusal
    ? fail(refusal)
    : {
        ok: true,
        value: { ...place, userId: account.userId, orgId: status.orgId, orgName: status.orgName }
      }
}

/** Turns what a source says in its own way into an answer for the page. */
async function answered<T>(work: () => Promise<KbResult<T>>): Promise<KbResult<T>> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof ImportSourceError) {
      return fail(error.code)
    }
    throw error
  }
}

/** What watching a folder would bring in; nothing is written. */
export const previewWatch = (
  scope: KnowledgeScope,
  targetId: string,
  source: KbWatchSource
): Promise<KbResult<KbWatchPreview>> =>
  answered(async () => {
    const ready = await prepare(scope, source)
    if (!ready.ok) {
      return ready
    }
    const { name, path, drive } = ready.value
    const scan = drive
      ? await scanDriveFolder(drive, emptyWatchIndex())
      : await scanWatchedFolder(path)
    if (!scan) {
      return fail(drive ? 'drive_folder_gone' : 'file_unreadable')
    }
    const files = scan.files.map((file): KbImportEntry => ({
      path: `${name}/${file.path}`,
      // Only the export of a Google document has a size; the service refuses empty files.
      bytes: Math.max(1, file.size)
    }))
    const skipped = scan.problems.map((problem) => ({
      ...problem,
      path: `${name}/${problem.path}`
    }))
    const plan = await planImportOf(scope, targetId, name, files, skipped)
    return plan.ok
      ? {
          ok: true,
          value: {
            name,
            preview: plan.value,
            provider: drive ? 'google-drive' : kbWatchProvider(path),
            onlineOnly: scan.files.filter((file) => file.onlineOnly).length
          }
        }
      : plan
  })

export const addWatch = (
  scope: KnowledgeScope,
  targetId: string,
  source: KbWatchSource
): Promise<KbResult<KbWatchedFolder>> =>
  answered(async () => {
    const ready = await prepare(scope, source)
    if (!ready.ok) {
      return ready
    }
    const target = await connect(
      scope,
      (connection) => knowledgeApi(connection).get(targetId),
      ready.value.orgId,
      ready.value.userId
    )
    if (!target.ok) {
      return target
    }
    return target.value.kind === 'file'
      ? fail('not_a_folder')
      : watches().add({ ...ready.value, scope, targetId, targetName: target.value.name })
  })

export const removeWatch = (id: string): Promise<void> => watches().remove(id)
export const pauseWatch = (id: string, paused: boolean): Promise<void> =>
  watches().setPaused(id, paused)
export const checkWatch = (id: string, removal: WatchPassInput['removal']): Promise<void> =>
  watches().checkNow(id, removal)
