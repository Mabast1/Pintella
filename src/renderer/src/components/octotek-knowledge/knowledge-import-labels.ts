// OctoTEK: plain words for groups and for everything an import says in codes.
import type { Translate } from '@/i18n/use-translate'
import type { KbAccessEntry } from '../../../../shared/octotek/knowledge'
import type { KbGroup, KbImportReason } from '../../../../shared/octotek/knowledge-imports'
import { kbReadFailureText } from './knowledge-labels'

export const kbMemberCount = (count: number, t: Translate): string =>
  t('octotek.knowledge.share.memberCount', '{{count}} members', {
    count,
    defaultValue_one: '{{count}} member'
  })

/** A group as lists show it: its name, and how many people are in it. */
export function kbGroupName(
  entry: Pick<KbAccessEntry, 'principalId' | 'name' | 'memberCount'>,
  groups: readonly KbGroup[],
  t: Translate
): { name: string; detail: string | null } {
  const group = groups.find((candidate) => candidate.id === entry.principalId)
  const count = entry.memberCount ?? group?.memberCount
  return {
    name: entry.name ?? group?.name ?? t('octotek.knowledge.share.unknownGroup', 'Deleted group'),
    detail: typeof count === 'number' ? kbMemberCount(count, t) : null
  }
}

function reasonText(reason: KbImportReason, t: Translate): string {
  switch (reason) {
    case 'ignored':
      return t('octotek.knowledge.import.reason.ignored', 'Hidden or system file')
    case 'name_invalid':
      return t('octotek.knowledge.import.reason.nameInvalid', 'The name or path cannot be used')
    case 'unsupported_type':
      return t(
        'octotek.knowledge.import.reason.unsupportedType',
        'This type of file is not supported'
      )
    case 'empty_file':
      return t('octotek.knowledge.import.reason.emptyFile', 'The file is empty')
    case 'too_large':
    case 'file_too_large':
      return t('octotek.knowledge.import.reason.tooLarge', 'Larger than 25 MB')
    case 'too_deep':
      return t('octotek.knowledge.import.reason.tooDeep', 'More than 10 folders deep')
    case 'duplicate':
      return t(
        'octotek.knowledge.import.reason.duplicate',
        'A file with this name is already there'
      )
    case 'name_taken':
      return t('octotek.knowledge.import.reason.nameTaken', 'A file has the name a folder needs')
    case 'forbidden':
      return t('octotek.knowledge.import.reason.forbidden', 'You cannot add to a folder on the way')
    case 'document_limit':
      return t(
        'octotek.knowledge.import.reason.documentLimit',
        'The plan has reached its number of documents'
      )
    case 'storage_limit':
      return t('octotek.knowledge.import.reason.storageLimit', 'The storage for this plan is full')
    case 'limit_reached':
      return t('octotek.knowledge.import.reason.limitReached', 'Too many new folders in one import')
    case 'not_uploaded':
      return t('octotek.knowledge.import.reason.notUploaded', 'Not uploaded')
    case 'link':
      return t('octotek.knowledge.import.reason.link', 'Links and shortcuts are not followed')
    case 'unreadable':
      return t('octotek.knowledge.import.reason.unreadable', 'Could not be read on this computer')
    case 'too_many_files':
      return t('octotek.knowledge.import.reason.tooManyFiles', 'Too many files for one import')
    case 'unsafe_path':
      return t('octotek.knowledge.import.reason.unsafePath', 'The path points outside the ZIP file')
    case 'canceled':
      return t(
        'octotek.knowledge.import.reason.canceled',
        'Not uploaded because the import was canceled'
      )
    case 'duplicate_file':
      return t(
        'octotek.knowledge.import.reason.duplicateFile',
        'This exact file is already in the folder'
      )
    case 'file_unreadable':
      return t(
        'octotek.knowledge.import.reason.fileUnreadable',
        'Could not be opened on this computer, or is protected or damaged'
      )
    case 'upload_mismatch':
      return t(
        'octotek.knowledge.import.reason.uploadMismatch',
        'The file changed while it was uploading'
      )
    case 'import_not_found':
      return t(
        'octotek.knowledge.import.reason.importNotFound',
        'The import was closed before this file was sent'
      )
    case 'item_not_found':
      return t('octotek.knowledge.import.reason.itemNotFound', 'The folder is no longer there')
    case 'rate_limited':
      return t('octotek.knowledge.import.reason.rateLimited', 'Too much at once')
    case 'network_error':
      return t('octotek.knowledge.import.reason.networkError', 'The service could not be reached')
    case 'server_error':
      return t('octotek.knowledge.import.reason.serverError', 'The service had a problem')
    case 'not_signed_in':
      return t('octotek.knowledge.import.reason.notSignedIn', 'Nobody is signed in')
    case 'org_suspended':
      return t('octotek.knowledge.import.reason.orgSuspended', 'The organization is paused')
    case 'unreadable_file':
    case 'no_text':
    case 'encrypted_file':
    case 'too_large_unpacked':
    case 'file_missing':
    case 'embedding_failed':
    case 'too_many_attempts':
      return kbReadFailureText(reason, t)
  }
}

/** Why a file of an import was skipped or failed; never the code itself. */
export function kbImportReasonText(reason: string, t: Translate): string {
  if (reason === 'removed_there') {
    return t('octotek.knowledge.watch.reason.removedThere', 'Deleted in Knowledge, so it stays out')
  }
  if (reason === 'google_link') {
    return t(
      'octotek.knowledge.watch.reason.googleLink',
      'Google Docs, Sheets and Slides are only links on a computer. To include them, pull the folder from Google Drive instead.'
    )
  }
  if (reason === 'drive_refused') {
    return t(
      'octotek.knowledge.watch.reason.driveRefused',
      'Google did not let this file be copied'
    )
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a code this build does not know gets the general sentence below.
  const known = reasonText(reason as KbImportReason, t) as string | undefined
  return known ?? t('octotek.knowledge.import.reason.other', 'Could not be imported')
}
