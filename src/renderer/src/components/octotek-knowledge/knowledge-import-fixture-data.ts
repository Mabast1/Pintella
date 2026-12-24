// Invented groups and imports for the Knowledge fixtures. No real data.
import type { KbAccess, KbMovePreview } from '../../../../shared/octotek/knowledge'
import type {
  KbGroup,
  KbImportGroup,
  KbImportJob,
  KbImportPreview,
  KbImportReportRow
} from '../../../../shared/octotek/knowledge-imports'
import { ACCESS, OPERATIONS, uuid } from './knowledge-fixture-data'

export const GROUPS: KbGroup[] = [
  { id: uuid(601), name: 'Front desk team', description: null, memberCount: 6, mine: false },
  { id: uuid(602), name: 'Hygienists', description: null, memberCount: 9, mine: true },
  { id: uuid(603), name: 'Office managers', description: null, memberCount: 3, mine: false },
  { id: uuid(604), name: 'Billing', description: null, memberCount: 1, mine: false }
]

type Entry = KbAccess['entries'][number]

const groupEntry = (group: KbGroup, level: Entry['level'], from: string | null): Entry => ({
  principalType: 'group',
  principalId: group.id,
  email: null,
  name: group.name,
  memberCount: group.memberCount,
  level,
  inherited: from !== null,
  fromItemId: from === null ? null : OPERATIONS.id,
  fromItemName: from
})

export const ACCESS_WITH_GROUPS: KbAccess = {
  ...ACCESS,
  entries: [
    groupEntry(GROUPS[1], 'editor', null),
    ...ACCESS.entries.slice(0, 2),
    groupEntry(GROUPS[2], 'manager', 'Operations'),
    ...ACCESS.entries.slice(2)
  ]
}

export const MOVE_PREVIEW_WITH_GROUPS: KbMovePreview = {
  accessChanges: true,
  before: [groupEntry(GROUPS[2], 'manager', 'Operations'), ...ACCESS.entries.slice(2)],
  after: [
    groupEntry(GROUPS[1], 'viewer', 'Clinical'),
    groupEntry(GROUPS[0], 'viewer', 'Clinical'),
    ACCESS.entries[2]
  ],
  // What the service works out: people a remaining group covers are not listed as losing access.
  gains: [groupEntry(GROUPS[1], 'viewer', 'Clinical'), groupEntry(GROUPS[0], 'viewer', 'Clinical')],
  losses: [groupEntry(GROUPS[2], 'manager', 'Operations'), ...ACCESS.entries.slice(3)]
}

export const IMPORT_PREVIEW: KbImportPreview = {
  planId: uuid(801),
  sourceKind: 'folder',
  sourceName: 'Policies 2026',
  targetId: OPERATIONS.id,
  foldersToCreate: 14,
  folderExamples: [
    'Policies 2026',
    'Policies 2026/Clinical',
    'Policies 2026/Clinical/Infection control',
    'Policies 2026/Front desk',
    'Policies 2026/Front desk/Scripts',
    'Policies 2026/People'
  ],
  filesToUpload: 2318,
  filesToReplace: 2,
  bytesToUpload: 1.7 * 1024 ** 3,
  filesSkipped: 47,
  skipped: [
    {
      reason: 'ignored',
      count: 21,
      examples: ['Policies 2026/.DS_Store', 'Policies 2026/Clinical/~$Draft.docx']
    },
    {
      reason: 'unsupported_type',
      count: 17,
      examples: ['Policies 2026/Front desk/Team photo.png', 'Policies 2026/People/intro.mp4']
    },
    { reason: 'too_large', count: 4, examples: ['Policies 2026/Clinical/Training recording.pdf'] },
    { reason: 'duplicate', count: 3, examples: ['Policies 2026/Employee handbook 2026.pdf'] },
    { reason: 'link', count: 2, examples: ['Policies 2026/Shared drive'] }
  ],
  audience: ACCESS_WITH_GROUPS.entries.filter((entry) => entry.inherited),
  parts: 2
}

/** The same folder picked again: every file is already there, so there is nothing to start. */
export const IMPORT_PREVIEW_ALL_THERE: KbImportPreview = {
  ...IMPORT_PREVIEW,
  foldersToCreate: 0,
  folderExamples: [],
  filesToUpload: 0,
  filesToReplace: 0,
  bytesToUpload: 0,
  filesSkipped: 2318,
  skipped: [
    {
      reason: 'duplicate',
      count: 2318,
      examples: ['Policies 2026/Employee handbook 2026.pdf', 'Policies 2026/Clinical/Recall.docx']
    }
  ],
  parts: 1
}

export const IMPORT_JOB_RUNNING: KbImportJob = {
  jobId: uuid(802),
  sourceKind: 'folder',
  sourceName: 'Policies 2026',
  targetId: OPERATIONS.id,
  state: 'uploading',
  total: 2318,
  handled: 1243,
  uploaded: 1240,
  reading: 96,
  ready: 1139,
  failed: 5,
  skipped: 47,
  foldersCreated: 14,
  canceling: false,
  error: null,
  importIds: [uuid(803)],
  startedAt: 1,
  finishedAt: null
}

export const IMPORT_JOB_DONE: KbImportJob = {
  ...IMPORT_JOB_RUNNING,
  state: 'done',
  handled: 2318,
  uploaded: 2311,
  reading: 0,
  ready: 2306,
  failed: 5,
  importIds: [uuid(803), uuid(804)],
  finishedAt: 2
}

const row = (
  path: string,
  outcome: KbImportReportRow['outcome'],
  reason: string
): KbImportReportRow => ({ path: `Policies 2026/${path}`, outcome, reason })

const many = (count: number, reason: string, path: (n: number) => string): KbImportReportRow[] =>
  Array.from({ length: count }, (_, n) => row(path(n), 'skipped', reason))

export const IMPORT_REPORT: KbImportReportRow[] = [
  row('Clinical/Signed consent forms (scan).pdf', 'failed', 'no_text'),
  row('Clinical/X-ray protocol (scan).pdf', 'failed', 'no_text'),
  row('People/Payroll summary.xlsx', 'failed', 'encrypted_file'),
  row('Front desk/Scripts/Recall script.docx', 'failed', 'duplicate_file'),
  row('Clinical/Sedation log.pdf', 'failed', 'network_error'),
  ...many(21, 'ignored', (n) => (n === 0 ? '.DS_Store' : `Clinical/~$Draft ${n}.docx`)),
  ...many(17, 'unsupported_type', (n) => `Front desk/Team photo ${n + 1}.png`),
  ...many(4, 'too_large', (n) => `Clinical/Training recording ${n + 1}.pdf`),
  ...many(3, 'duplicate', (n) => `Employee handbook 202${n + 4}.pdf`),
  ...many(2, 'link', (n) => `Shared drive ${n + 1}`)
]

const totals = (done: number, failed: number, skipped: number): KbImportGroup['totals'] => ({
  foldersCreated: 14,
  filesPlanned: done + failed,
  filesWaiting: 0,
  filesProcessing: 0,
  filesDone: done,
  filesFailed: failed,
  filesSkipped: skipped,
  bytesPlanned: 1024 ** 3
})

const recent = (
  n: number,
  sourceName: string,
  status: KbImportGroup['status'],
  day: number,
  counts: [number, number, number],
  sourceKind: KbImportGroup['sourceKind'] = 'folder'
): KbImportGroup => ({
  ids: [uuid(810 + n)],
  sourceKind,
  sourceName,
  targetItemId: OPERATIONS.id,
  status,
  totals: totals(...counts),
  createdByEmail: 'sam@harbordental.example',
  createdAt: `2026-12-${String(day).padStart(2, '0')}T15:20:00Z`,
  finishedAt: status === 'running' ? null : `2026-12-${String(day).padStart(2, '0')}T15:41:00Z`
})

export const RECENT_IMPORTS: KbImportGroup[] = [
  recent(1, 'Policies 2026', 'done', 22, [2306, 5, 47]),
  recent(2, 'Vendor contracts', 'done', 18, [86, 0, 2], 'zip'),
  recent(3, 'Old shared drive', 'canceled', 11, [412, 3, 1960]),
  recent(4, 'Onboarding packets', 'done', 4, [38, 1, 0], 'zip')
]
