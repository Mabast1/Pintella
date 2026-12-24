// OctoTEK: what the `knowledge import` commands print. File names come from the person's disk and
// from documents, so they are marked as quoted content like every other name knowledge prints.
import type { KbAccessEntry } from '../../shared/octotek/knowledge'
import {
  groupKbImportReasons,
  type KbImport,
  type KbImportGroup,
  type KbImportJob,
  type KbImportPreview,
  type KbImportReason,
  type KbImportReportRow,
  type KbImportSkipGroup,
  type KbImportTotals
} from '../../shared/octotek/knowledge-imports'
import { inlineUntrusted } from '../../shared/quoted-text-fence'
import { formatFileSize } from '../../shared/text/format-bytes'

/** Why a file of an import was skipped or failed, in plain words. */
export const IMPORT_REASON_TEXT: Record<KbImportReason, string> = {
  ignored: 'Hidden or system file',
  name_invalid: 'The name or path cannot be used',
  unsupported_type: 'This type of file is not supported',
  empty_file: 'The file is empty',
  too_large: 'Larger than 25 MB',
  too_deep: 'More than 10 folders deep',
  duplicate: 'A file with this name is already there',
  name_taken: 'A file has the name a folder needs',
  forbidden: 'You cannot add to a folder on the way',
  document_limit: 'The plan has reached its number of documents',
  storage_limit: 'The storage for this plan is full',
  limit_reached: 'Too many new folders in one import',
  not_uploaded: 'Not uploaded',
  link: 'Links and shortcuts are not followed',
  unreadable: 'Could not be read on this computer',
  too_many_files: 'Past the number of files one import takes',
  unsafe_path: 'The path points outside the ZIP file',
  canceled: 'Not uploaded because the import was canceled',
  duplicate_file: 'This exact file is already in the folder',
  file_too_large: 'Larger than 25 MB',
  file_unreadable: 'Could not be opened on this computer, or is protected or damaged',
  upload_mismatch: 'The file changed while it was uploading',
  import_not_found: 'The import was closed before this file was sent',
  item_not_found: 'The folder is no longer there',
  rate_limited: 'Too much at once',
  network_error: 'The service could not be reached',
  server_error: 'The service had a problem',
  not_signed_in: 'Nobody is signed in',
  org_suspended: 'The organization is paused',
  unreadable_file: 'The file is damaged or empty',
  no_text: 'The PDF has no text layer (it looks scanned)',
  encrypted_file: 'The file is protected with a password',
  too_large_unpacked: 'The file holds too much to read',
  file_missing: 'The upload did not finish',
  embedding_failed: 'Reading did not finish. Upload it again later',
  too_many_attempts: 'Reading did not finish. Upload it again later'
}

export function importReasonText(reason: string): string {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: an unknown code falls through to the default below.
  return IMPORT_REASON_TEXT[reason as KbImportReason] ?? `Not imported (${reason})`
}

const n = (count: number): string => count.toLocaleString('en-US')
const plural = (count: number, word: string): string =>
  `${n(count)} ${word}${count === 1 ? '' : 's'}`
const quoted = (text: string): string => inlineUntrusted(text, 400)

function audienceLine(entry: KbAccessEntry): string {
  const who =
    entry.principalType === 'everyone'
      ? 'Everyone in the organization'
      : entry.principalType === 'group'
        ? `Group ${quoted(entry.name ?? 'without a name')} (${plural(entry.memberCount ?? 0, 'member')})`
        : quoted(entry.email ?? 'Former member')
  return `  ${who}: ${entry.level}`
}

const groupLines = (groups: readonly KbImportSkipGroup[]): string[] =>
  groups.flatMap((group) => [
    `  ${importReasonText(group.reason)}: ${n(group.count)}`,
    ...group.examples.map((path) => `    ${quoted(path)}`),
    ...(group.count > group.examples.length
      ? [`    and ${n(group.count - group.examples.length)} more`]
      : [])
  ])

/** Every failed or skipped file is listed: this is the report a person or colleague acts on. */
const reasonLines = (rows: readonly { path: string; reason?: string | null }[]): string[] =>
  groupLines(groupKbImportReasons(rows, Number.MAX_SAFE_INTEGER))

/** The plan of an import. Only a dry run says that nothing was changed: a real import goes on. */
export function formatImportPlan(preview: KbImportPreview, dryRun = true): string {
  return [
    `Plan for ${quoted(preview.sourceName)} (${preview.sourceKind}).${dryRun ? ' Nothing was changed.' : ''}`,
    `Files to upload: ${n(preview.filesToUpload)} (${formatFileSize(preview.bytesToUpload)})`,
    ...(preview.filesToReplace > 0
      ? [`  Of these, uploaded again after a failed read: ${n(preview.filesToReplace)}`]
      : []),
    `Folders to create: ${n(preview.foldersToCreate)}`,
    ...preview.folderExamples.map((folder) => `  ${quoted(folder)}`),
    ...(preview.foldersToCreate > preview.folderExamples.length
      ? [`  and ${n(preview.foldersToCreate - preview.folderExamples.length)} more`]
      : []),
    `Files skipped: ${n(preview.filesSkipped)}`,
    ...groupLines(preview.skipped),
    ...(preview.audience
      ? ['Who will see these files:', ...preview.audience.map(audienceLine)]
      : []),
    ...(preview.parts > 1
      ? [`This is sent as ${preview.parts} imports of up to 2,000 files each.`]
      : [])
  ].join('\n')
}

export const formatImportProgress = (job: KbImportJob): string =>
  `Uploaded ${n(job.uploaded)} of ${n(job.total)}, being read ${n(job.reading)}, ready ${n(job.ready)}, failed ${n(job.failed)}, skipped ${n(job.skipped)}`

export function formatImportResult(result: {
  job: KbImportJob
  report: KbImportReportRow[]
}): string {
  const { job, report } = result
  const failed = report.filter((row) => row.outcome === 'failed')
  const skipped = report.filter((row) => row.outcome === 'skipped')
  return [
    job.state === 'canceled'
      ? `Import of ${quoted(job.sourceName)} was canceled. Files already uploaded stay.`
      : job.error
        ? `Import of ${quoted(job.sourceName)} stopped early: ${importReasonText(job.error)}.`
        : `Import of ${quoted(job.sourceName)} finished.`,
    `Ready: ${n(job.ready)}. Still being read: ${n(job.reading)}. Failed: ${n(job.failed)}. Skipped: ${n(job.skipped)}. Folders created: ${n(job.foldersCreated)}.`,
    ...(failed.length > 0 ? ['Failed:', ...reasonLines(failed)] : []),
    ...(skipped.length > 0 ? ['Skipped:', ...reasonLines(skipped)] : []),
    ...(job.importIds.length > 0
      ? [`See it again with: knowledge import-status ${job.importIds[0]}`]
      : [])
  ].join('\n')
}

const totalsLine = (totals: KbImportTotals): string =>
  `ready ${n(totals.filesDone)}, being read ${n(totals.filesProcessing)}, waiting ${n(totals.filesWaiting)}, failed ${n(totals.filesFailed)}, skipped ${n(totals.filesSkipped)}`

export function formatImportList(imports: readonly KbImportGroup[]): string {
  if (imports.length === 0) {
    return 'No imports yet.'
  }
  return imports
    .map((row) =>
      [
        `${row.createdAt.slice(0, 16).replace('T', ' ')}  ${row.status.padEnd(8)}  ${quoted(row.sourceName)} (${row.sourceKind})`,
        `  ${totalsLine(row.totals)}`,
        `  ${row.ids.length > 1 ? `${row.ids.length} parts: ` : 'id: '}${row.ids.join(' ')}`
      ].join('\n')
    )
    .join('\n')
}

export function formatImportStatus(row: KbImport): string {
  const report = row.report ?? []
  const failed = report.filter((entry) => entry.outcome === 'failed')
  const skipped = report.filter((entry) => entry.outcome === 'skipped')
  return [
    `Import ${row.id}: ${quoted(row.sourceName)} (${row.sourceKind}), ${row.status}`,
    `Started ${row.createdAt}${row.finishedAt ? `, finished ${row.finishedAt}` : ''}`,
    `Files: ${totalsLine(row.totals)}. Folders created: ${n(row.totals.foldersCreated)}.`,
    ...(failed.length > 0 ? ['Failed:', ...reasonLines(failed)] : []),
    ...(skipped.length > 0 ? ['Skipped:', ...reasonLines(skipped)] : [])
  ].join('\n')
}
