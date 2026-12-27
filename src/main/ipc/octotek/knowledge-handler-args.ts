// OctoTEK: checks for everything the Knowledge page sends over IPC. Null means refuse the call.
import { isAbsolute } from 'node:path'
import type { KbLevel } from '../../../shared/octotek/knowledge'
import type { KbImportSourceKind } from '../../../shared/octotek/knowledge-imports'
import {
  KB_NAME_MAX_LENGTH,
  KB_QUERY_MAX_LENGTH,
  type KbGrantTarget,
  type KbScope,
  type KbUploadTarget
} from '../../../shared/octotek/knowledge-bridge'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// oxlint-disable-next-line no-control-regex -- names with control characters are refused on purpose
const CONTROL = /[\u0000-\u001f\u007f]/
const PATH_MAX_LENGTH = 4096

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const scopeArg = (value: unknown): KbScope | null =>
  value === 'organization' || value === 'private' ? value : null

export const idArg = (value: unknown): string | null =>
  typeof value === 'string' && UUID.test(value) ? value : null

/** One organization to read from; `null` is the one being worked in. */
export function orgArg(value: unknown): { orgId: string | undefined } | null {
  if (value === null || value === undefined) {
    return { orgId: undefined }
  }
  const orgId = idArg(value)
  return orgId ? { orgId } : null
}

export const chunkIndexArg = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null

/** A folder to look in or create under; `null` is the top level. */
export function parentArg(value: unknown): { parentId: string | null } | null {
  if (value === null || value === undefined) {
    return { parentId: null }
  }
  const parentId = idArg(value)
  return parentId ? { parentId } : null
}

/** A file or folder name: trimmed, bounded, one line, never a path. */
export function nameArg(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const name = value.trim()
  if (name === '' || name.length > KB_NAME_MAX_LENGTH || CONTROL.test(name)) {
    return null
  }
  return name === '.' || name === '..' || /[/\\]/.test(name) ? null : name
}

export const levelArg = (value: unknown): KbLevel | null =>
  value === 'viewer' || value === 'editor' || value === 'manager' ? value : null

export function grantTargetArg(value: unknown): KbGrantTarget | null {
  if (!isRecord(value)) {
    return null
  }
  if (value.principalType === 'everyone') {
    return { principalType: 'everyone', principalId: null }
  }
  const principalType =
    value.principalType === 'user' || value.principalType === 'group' ? value.principalType : null
  const principalId = principalType ? idArg(value.principalId) : null
  return principalType && principalId ? { principalType, principalId } : null
}

export const importKindArg = (value: unknown): KbImportSourceKind | null =>
  value === 'folder' || value === 'zip' ? value : null

/** The service's import ids of one import, as the page got them from a list. */
export function idListArg(value: unknown, max: number): string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > max) {
    return null
  }
  const ids = value.map(idArg)
  return ids.every((id): id is string => id !== null) ? ids : null
}

export function queryArg(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const query = value.trim()
  return query === '' || query.length > KB_QUERY_MAX_LENGTH ? null : query
}

export function listOptionsArg(
  value: unknown
): { parentId: string | null; trashed: boolean } | null {
  if (!isRecord(value)) {
    return null
  }
  const parent = parentArg(value.parentId)
  return parent ? { parentId: parent.parentId, trashed: value.trashed === true } : null
}

export function uploadTargetArg(value: unknown): KbUploadTarget | null {
  if (!isRecord(value)) {
    return null
  }
  const parentId = idArg(value.parentId)
  const itemId = idArg(value.itemId)
  // Exactly one: a folder to add to, or a file to replace.
  if (parentId && value.itemId === undefined) {
    return { parentId }
  }
  return itemId && value.parentId === undefined ? { itemId } : null
}

/** A full path on this computer; relative paths and NUL bytes never reach the file system. */
export function filePathArg(value: unknown): string | null {
  return typeof value === 'string' &&
    value.length <= PATH_MAX_LENGTH &&
    !value.includes('\u0000') &&
    isAbsolute(value)
    ? value
    : null
}
