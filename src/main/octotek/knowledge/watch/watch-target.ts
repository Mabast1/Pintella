// OctoTEK: the Knowledge side of one check: calls that may end it, and the folders it fills there.
import type { KbItem, KbResult } from '../../../../shared/octotek/knowledge'
import type { KnowledgeApi } from '../knowledge-client'
import type { WatchIndex, WatchRecord } from './watch-state'

export type WatchCalls = <T>(
  operation: (api: Pick<KnowledgeApi, WatchApiCall>) => Promise<KbResult<T>>
) => Promise<KbResult<T>>
type WatchApiCall = 'get' | 'list' | 'createFolder' | 'upload' | 'rename' | 'move' | 'trash'

export const TARGET_GONE = 'target_gone'
/** Refusals every later file would get too, so the check ends and is tried again later. */
const STOPS_CHECK = new Set([
  'not_signed_in',
  'not_available',
  'network_error',
  'server_error',
  'rate_limited',
  'org_suspended',
  'org_not_found',
  'storage_limit',
  'document_limit'
])

/** Ends a check early; the rest waits for the next one. */
export class Stop extends Error {
  constructor(readonly code: string) {
    super(code)
  }
}

export const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')))
export const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)
const sameName = (a: string, b: string): boolean =>
  a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase()

export type WatchTarget = {
  call: WatchCalls
  childNamed: (parentId: string, name: string) => Promise<KbResult<KbItem | null>>
  folderId: (path: string) => Promise<KbResult<string>>
  checkTarget: () => Promise<void>
  /** Forgets what was listed, after something moved or another computer was faster. */
  forgetListings: () => void
}

/** What one check knows about Knowledge; listings are kept for this check only. */
export function watchTarget(
  record: Pick<WatchRecord, 'name' | 'targetId'>,
  index: WatchIndex,
  calls: WatchCalls,
  stopped: () => boolean
): WatchTarget {
  const listings = new Map<string, KbItem[]>()

  const call = async <T>(operation: Parameters<typeof calls<T>>[0]): Promise<KbResult<T>> => {
    if (stopped()) {
      throw new Stop('canceled')
    }
    const answer = await calls(operation)
    if (!answer.ok && STOPS_CHECK.has(answer.error)) {
      throw new Stop(answer.error)
    }
    return answer
  }

  const childNamed = async (parentId: string, name: string): Promise<KbResult<KbItem | null>> => {
    let items = listings.get(parentId)
    if (!items) {
      const listed = await call((api) => api.list({ parentId }))
      if (!listed.ok) {
        return listed
      }
      items = listed.value
      listings.set(parentId, items)
    }
    return { ok: true, value: items.find((item) => sameName(item.name, name)) ?? null }
  }

  /** The folder in Knowledge for a folder on this computer, made or found on the way down. */
  const folderId = async (path: string): Promise<KbResult<string>> => {
    if (Object.hasOwn(index.folders, path)) {
      return { ok: true, value: index.folders[path] }
    }
    const parent: KbResult<string> =
      path === '' ? { ok: true, value: record.targetId } : await folderId(folderOf(path))
    if (!parent.ok) {
      return parent
    }
    const name = path === '' ? record.name : nameOf(path)
    const there = await childNamed(parent.value, name)
    if (!there.ok) {
      return there
    }
    if (there.value?.kind === 'file') {
      return { ok: false, error: 'name_taken' }
    }
    const folder: KbResult<KbItem> = there.value
      ? { ok: true, value: there.value }
      : await call((api) => api.createFolder(parent.value, name))
    if (!folder.ok) {
      listings.delete(parent.value)
      return folder
    }
    index.folders[path] = folder.value.id
    return { ok: true, value: folder.value.id }
  }

  /** The folder this watch fills must still be there; nothing is made again behind a person's back. */
  const checkTarget = async (): Promise<void> => {
    const id = index.folders[''] ?? record.targetId
    const found = await call((api) => api.get(id))
    if (found.ok ? found.value.trashedAt !== null : found.error === 'item_not_found') {
      throw new Stop(TARGET_GONE)
    }
    if (!found.ok) {
      throw new Stop(found.error)
    }
  }

  return { call, childNamed, folderId, checkTarget, forgetListings: () => listings.clear() }
}
