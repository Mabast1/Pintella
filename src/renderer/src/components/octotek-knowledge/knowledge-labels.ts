// OctoTEK: plain words for everything the knowledge service says in codes.
import { kbWatchErrorText } from './knowledge-watch-labels'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import type { Translate } from '@/i18n/use-translate'
import {
  kbFileExtension,
  type KbItem,
  type KbLevel,
  type KbPerson
} from '../../../../shared/octotek/knowledge'
import { formatFileSize } from '../../../../shared/text/format-bytes'

export const canEdit = (level: KbLevel | null | undefined): boolean =>
  level === 'editor' || level === 'manager'
export const canManage = (level: KbLevel | null | undefined): boolean => level === 'manager'

export const isBeingRead = (item: KbItem): boolean =>
  item.file?.status === 'uploading' ||
  item.file?.status === 'queued' ||
  item.file?.status === 'processing'

export function kbLevelLabel(level: KbLevel, t: Translate): string {
  switch (level) {
    case 'viewer':
      return t('octotek.knowledge.level.viewer', 'Viewer')
    case 'editor':
      return t('octotek.knowledge.level.editor', 'Editor')
    case 'manager':
      return t('octotek.knowledge.level.manager', 'Manager')
  }
}

export function kbLevelHint(level: KbLevel, t: Translate): string {
  switch (level) {
    case 'viewer':
      return t('octotek.knowledge.level.viewerHint', 'Can open and download')
    case 'editor':
      return t('octotek.knowledge.level.editorHint', 'Can also add, rename and move')
    case 'manager':
      return t('octotek.knowledge.level.managerHint', 'Can also share and delete')
  }
}

/** "PDF", "Word document", "Folder": what a row is, in the words of an office. */
export function kbKindLabel(
  item: Pick<KbItem, 'kind' | 'name'>,
  t: Translate,
  personal = false
): string {
  // A person's own library has no departments: its top level is just folders.
  if (item.kind === 'department' && !personal) {
    return t('octotek.knowledge.kind.department', 'Department')
  }
  if (item.kind === 'department') {
    return t('octotek.knowledge.kind.folder', 'Folder')
  }
  if (item.kind === 'folder') {
    return t('octotek.knowledge.kind.folder', 'Folder')
  }
  switch (kbFileExtension(item.name)) {
    case 'pdf':
      return t('octotek.knowledge.kind.pdf', 'PDF')
    case 'docx':
      return t('octotek.knowledge.kind.word', 'Word document')
    case 'pptx':
      return t('octotek.knowledge.kind.powerpoint', 'PowerPoint')
    case 'xlsx':
      return t('octotek.knowledge.kind.excel', 'Excel sheet')
    case 'csv':
      return t('octotek.knowledge.kind.csv', 'CSV')
    case 'html':
    case 'htm':
      return t('octotek.knowledge.kind.html', 'Web page')
    case 'md':
    case 'markdown':
      return t('octotek.knowledge.kind.markdown', 'Markdown')
    case 'txt':
      return t('octotek.knowledge.kind.text', 'Text')
    case null:
    default:
      return t('octotek.knowledge.kind.file', 'File')
  }
}

export function kbKindLine(item: KbItem, t: Translate, personal = false): string {
  const kind = kbKindLabel(item, t, personal)
  return item.file ? `${kind} · ${formatFileSize(item.file.bytes)}` : kind
}

// Kept as one object: the formatter cache is keyed by it.
const ITEM_DATE: Intl.DateTimeFormatOptions = { dateStyle: 'medium' }

/** When it was last changed, or put in the trash. */
export function kbItemDate(item: KbItem, locale: string): string {
  const when = new Date(item.trashedAt ?? item.updatedAt)
  return Number.isNaN(when.getTime()) ? '' : uiDateTimeFormat(ITEM_DATE, locale).format(when)
}

/** Why a file could not be read, by the code kept on its version. */
export function kbReadFailureText(code: string | null | undefined, t: Translate): string {
  switch (code) {
    case 'no_text':
      return t(
        'octotek.knowledge.readFailed.noText',
        'This PDF has no text layer (it looks scanned)'
      )
    case 'encrypted_file':
      return t('octotek.knowledge.readFailed.encrypted', 'This file is protected with a password')
    case 'unreadable_file':
      return t('octotek.knowledge.readFailed.unreadable', 'This file is damaged or empty')
    case 'too_large_unpacked':
      return t('octotek.knowledge.readFailed.tooLarge', 'This file holds too much to read')
    case 'file_missing':
      return t('octotek.knowledge.readFailed.missing', 'The upload did not finish. Upload it again')
    case 'embedding_failed':
    case 'too_many_attempts':
      return t(
        'octotek.knowledge.readFailed.retryLater',
        'Reading did not finish. Upload it again later'
      )
    case null:
    case undefined:
    default:
      return t('octotek.knowledge.readFailed.other', 'This file could not be read')
  }
}

/** One sentence for a refused action; never the code itself. */
export function kbErrorText(code: string, t: Translate): string {
  switch (code) {
    case 'not_signed_in':
      return t('octotek.knowledge.error.notSignedIn', 'Sign in to use Knowledge.')
    case 'not_available':
      return t('octotek.knowledge.error.notAvailable', 'Knowledge is not available right now.')
    case 'network_error':
      return t(
        'octotek.knowledge.error.offline',
        'Could not reach the service. Check your connection and try again.'
      )
    case 'org_suspended':
      return t(
        'octotek.knowledge.error.suspended',
        'This organization is paused. Contact OctoTEK to turn it back on.'
      )
    case 'forbidden':
      return t('octotek.knowledge.error.forbidden', 'You do not have access to do that.')
    case 'org_not_found':
    case 'no_organization':
      return t('octotek.knowledge.error.orgNotFound', 'This organization could not be found.')
    case 'item_not_found':
    case 'version_not_found':
      return t(
        'octotek.knowledge.error.itemNotFound',
        'This is no longer here. It may have been moved or deleted.'
      )
    case 'member_not_found':
      return t(
        'octotek.knowledge.error.memberNotFound',
        'That person is no longer in the organization.'
      )
    case 'grant_not_found':
      return t('octotek.knowledge.error.grantNotFound', 'That person is not on this list.')
    case 'personal_org':
      return t('octotek.knowledge.onlyYou', 'Only you can see your library')
    case 'not_a_folder':
      return t('octotek.knowledge.error.notAFolder', 'Choose a folder.')
    case 'unsupported_type':
      return t('octotek.knowledge.error.unsupportedType', 'This type of file is not supported.')
    case 'file_too_large':
      return t('octotek.knowledge.error.fileTooLarge', 'This file is larger than 25 MB.')
    case 'file_unreadable':
      return t(
        'octotek.knowledge.error.fileUnreadable',
        'This file is empty or could not be opened on this computer.'
      )
    case 'upload_mismatch':
      return t(
        'octotek.knowledge.error.uploadMismatch',
        'The file changed while it was uploading. Try again.'
      )
    case 'name_taken':
      return t('octotek.knowledge.error.nameTaken', 'Something with this name is already here.')
    case 'duplicate_file':
      return t('octotek.knowledge.error.duplicateFile', 'This exact file is already here.')
    case 'too_deep':
      return t('octotek.knowledge.error.tooDeep', 'Folders cannot go this many levels deep.')
    case 'parent_trashed':
      return t('octotek.knowledge.error.parentTrashed', 'That folder is in the trash.')
    case 'last_manager':
      return t(
        'octotek.knowledge.error.lastManager',
        'There must always be at least one manager. Make someone else a manager first.'
      )
    case 'storage_limit':
      return t(
        'octotek.knowledge.error.storageLimit',
        'The storage for this plan is full. Delete files you no longer need, or ask an admin about a larger plan.'
      )
    case 'document_limit':
      return t(
        'octotek.knowledge.error.documentLimit',
        'This plan has reached its number of documents. Delete files you no longer need, or ask an admin about a larger plan.'
      )
    case 'rate_limited':
      return t(
        'octotek.knowledge.error.rateLimited',
        'Too much at once. Wait a moment and try again.'
      )
    case 'search_unavailable':
      return t(
        'octotek.knowledge.error.searchUnavailable',
        'Search is not available right now. Try again in a moment.'
      )
    case 'not_ready':
      return t('octotek.knowledge.error.notReady', 'This file is still being read. Try again soon.')
    case 'group_not_found':
      return t('octotek.knowledge.error.groupNotFound', 'That group no longer exists.')
    case 'imports_not_available':
      return t(
        'octotek.knowledge.error.importsNotAvailable',
        'Importing folders is not available yet.'
      )
    case 'import_plan_expired':
      return t(
        'octotek.knowledge.error.importPlanExpired',
        'This preview is too old. Choose the folder or ZIP file again.'
      )
    case 'import_empty':
      return t('octotek.knowledge.error.importEmpty', 'There are no files to import there.')
    case 'import_too_many_files':
      return t(
        'octotek.knowledge.error.importTooManyFiles',
        'There are more than 20,000 files there. Import a smaller folder, or its subfolders one at a time.'
      )
    case 'import_too_big':
      return t(
        'octotek.knowledge.error.importTooBig',
        'The files there add up to more than 5 GB. Import a smaller folder, or its subfolders one at a time.'
      )
    case 'too_many_entries':
      return t(
        'octotek.knowledge.error.tooManyEntries',
        'Too many files in one import. Import a smaller folder.'
      )
    case 'import_not_found':
      return t('octotek.knowledge.error.importNotFound', 'This import is no longer kept.')
    case 'import_not_zip':
      return t(
        'octotek.knowledge.error.importNotZip',
        'This is not a ZIP file, or the ZIP file is damaged.'
      )
    case 'import_single_file':
      return t(
        'octotek.knowledge.error.importSingleFile',
        'This is a single file, not a folder or a ZIP file. Upload it instead.'
      )
    case 'console_not_opened':
      return t(
        'octotek.knowledge.error.consoleNotOpened',
        'The Organization console could not be opened. Try again, or ask an owner or admin.'
      )
    case 'watch_already':
    case 'watch_overlaps':
    case 'watch_too_many':
    case 'watch_list_lost':
    case 'file_waiting':
    case 'drive_folder_gone':
    case 'drive_refused':
    case 'drive_not_connected':
    case 'drive_reconnect':
    case 'drive_gateway_off':
    case 'drive_blocked':
      return kbWatchErrorText(code, t)
    case 'invalid_request':
      return t(
        'octotek.knowledge.error.invalid',
        'That did not work. Check the name and try again.'
      )
    default:
      return t('octotek.knowledge.error.other', 'Something went wrong. Try again.')
  }
}

/** A person as the share list shows them: their name when the organization knows it. */
export function kbPersonName(
  entry: { principalId: string | null; email: string | null },
  people: readonly KbPerson[],
  t: Translate
): { name: string; detail: string | null } {
  const person = people.find((candidate) => candidate.userId === entry.principalId)
  const email = person?.email ?? entry.email
  if (person?.name) {
    return { name: person.name, detail: email }
  }
  return {
    name: email ?? t('octotek.knowledge.share.unknownPerson', 'Former member'),
    detail: null
  }
}
