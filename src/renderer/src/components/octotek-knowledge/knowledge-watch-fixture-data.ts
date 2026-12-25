// Invented folders kept up to date, and Google Drive answers, for the Knowledge fixtures.
import type {
  KbDriveAnswer,
  KbDriveFile,
  KbDriveFolders
} from '../../../../shared/octotek/knowledge-drive'
import type { KbWatchedFolder, KbWatchPreview } from '../../../../shared/octotek/knowledge-watch'
import { OPERATIONS, uuid } from './knowledge-fixture-data'
import { IMPORT_PREVIEW } from './knowledge-import-fixture-data'

const ACCOUNT = 'sam@example.com'

export const WATCH_PREVIEW: KbWatchPreview = {
  name: 'Policies 2026',
  preview: { ...IMPORT_PREVIEW, filesToUpload: 214, bytesToUpload: 88 * 1024 ** 2, parts: 1 },
  provider: 'google-drive',
  onlineOnly: 61
}

const WATCHED: KbWatchedFolder = {
  id: uuid(901),
  path: 'Google Drive / Policies 2026',
  drive: { account: ACCOUNT, url: 'https://drive.google.com/drive/folders/example-folder' },
  name: 'Policies 2026',
  provider: 'google-drive',
  scope: 'organization',
  targetId: OPERATIONS.id,
  targetName: 'Operations',
  orgId: uuid(1),
  orgName: 'Harbor Dental',
  state: 'current',
  error: null,
  files: 214,
  progress: null,
  removalCount: 0,
  problemCount: 3,
  problems: [
    { path: 'Front desk/Team photo.png', reason: 'unsupported_type' },
    { path: 'Front desk/Opening hours.gdoc', reason: 'google_link' },
    { path: 'People/Contract.pdf', reason: 'drive_refused' }
  ],
  lastCheckedAt: Date.UTC(2026, 11, 24, 15, 5),
  lastChangedAt: 1
}

export const WATCHED_FOLDERS: KbWatchedFolder[] = [
  { ...WATCHED, state: 'checking', progress: { done: 37, total: 214 }, files: 37 },
  {
    ...WATCHED,
    id: uuid(902),
    name: 'Templates',
    path: 'C:\\Users\\sam\\OneDrive - Harbor Dental\\Templates',
    drive: null,
    provider: 'onedrive',
    state: 'confirm_removal',
    removalCount: 38,
    files: 52,
    problemCount: 0,
    problems: []
  },
  {
    ...WATCHED,
    id: uuid(903),
    name: 'Price lists',
    path: 'G:\\My Drive\\Price lists',
    drive: null,
    files: 1,
    problemCount: 0,
    problems: []
  }
]

export const DRIVE_FOLDERS: KbDriveFolders = {
  state: 'ready',
  account: ACCOUNT,
  more: false,
  folders: ['Clients', 'Finance', 'Marketing', 'Policies 2026', 'Training'].map((name) => ({
    id: `folder-${name.replaceAll(' ', '-')}`,
    name,
    owner: ACCOUNT
  }))
}

const driveFile = (id: string, title: string, snippet: string, owner: string): KbDriveFile => ({
  id,
  title,
  mimeType: 'application/pdf',
  snippet,
  owner,
  modifiedTime: '2026-12-20T10:12:00Z',
  url: `https://drive.google.com/file/d/${id}/view`
})

export const DRIVE_ANSWER: KbDriveAnswer = {
  state: 'ready',
  account: ACCOUNT,
  files: [
    driveFile(
      'one',
      'Sterilization checklist (draft)',
      'Run the spore test every Monday before the first patient. Write the result in the log.',
      'ana@example.com'
    ),
    driveFile('two', 'Autoclave service 2026.pdf', 'Next service due in March.', ACCOUNT)
  ]
}
