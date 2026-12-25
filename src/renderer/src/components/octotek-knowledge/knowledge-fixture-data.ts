// Invented rows for the Knowledge fixtures: a dental group's shared files. No real data.
import type {
  KbAccess,
  KbFileVersion,
  KbItem,
  KbPerson,
  KbSearchResult,
  KbStatus,
  KbUsage
} from '../../../../shared/octotek/knowledge'

export const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

export const ORG_STATUS: KbStatus = {
  available: true,
  signedIn: true,
  orgId: uuid(1),
  orgName: 'Harbor Dental Group',
  personal: false,
  role: 'admin',
  maxFileBytes: 25 * 1024 * 1024,
  features: { groups: true, imports: true, trashExpires: true }
}

export const PERSONAL_STATUS: KbStatus = {
  ...ORG_STATUS,
  orgId: uuid(2),
  orgName: null,
  personal: true,
  role: 'owner'
}

export const USAGE: KbUsage = {
  storageBytes: 1.3 * 1024 ** 3,
  documents: 184,
  passages: 9120,
  storageLimitBytes: 5 * 1024 ** 3,
  documentLimit: 500,
  maxFileBytes: 25 * 1024 * 1024
}

function version(
  n: number,
  name: string,
  bytes: number,
  status: KbFileVersion['status'],
  errorCode: string | null = null
): KbFileVersion {
  return {
    id: uuid(900 + n),
    versionNo: 1,
    bytes,
    mime: null,
    extension: name.split('.').pop() ?? null,
    originalName: name,
    status,
    errorCode,
    pages: null,
    chunkCount: null,
    createdAt: '2026-12-01T09:00:00Z',
    readyAt: status === 'ready' ? '2026-12-01T09:01:00Z' : null
  }
}

function item(n: number, name: string, extra: Partial<KbItem> = {}): KbItem {
  return {
    id: uuid(100 + n),
    orgId: uuid(1),
    parentId: uuid(100),
    kind: 'folder',
    name,
    level: 'manager',
    access: 'inherited',
    open: true,
    status: 'active',
    trashedAt: null,
    createdAt: '2026-10-02T09:00:00Z',
    updatedAt: `2026-12-${String(22 - (n % 20)).padStart(2, '0')}T14:30:00Z`,
    file: null,
    currentVersionId: null,
    ...extra
  }
}

const file = (
  n: number,
  name: string,
  bytes: number,
  status: KbFileVersion['status'] = 'ready',
  extra: Partial<KbItem> = {},
  errorCode: string | null = null
): KbItem =>
  item(n, name, { kind: 'file', file: version(n, name, bytes, status, errorCode), ...extra })

export const OPERATIONS = item(0, 'Operations', { kind: 'department', parentId: null })

export const DEPARTMENTS: KbItem[] = [
  OPERATIONS,
  item(20, 'Clinical', { kind: 'department', parentId: null, level: 'editor' }),
  item(21, 'People and payroll', {
    kind: 'department',
    parentId: null,
    level: 'viewer',
    access: 'restricted'
  }),
  item(22, 'Front desk', { kind: 'department', parentId: null, level: 'viewer' })
]

export const SHARED_WITH_ME: KbItem[] = [
  file(30, 'Q4 marketing calendar.xlsx', 86_000, 'ready', { level: 'viewer', access: 'shared' })
]

export const OPERATIONS_ROWS: KbItem[] = [
  item(1, 'Vendor contracts', { access: 'restricted', open: false }),
  item(2, 'Opening and closing checklists', { access: 'shared' }),
  file(3, 'Employee handbook 2026.pdf', 2_480_000),
  file(4, 'Sterilization protocol.docx', 412_000, 'processing'),
  file(5, 'Supply order template.xlsx', 96_000, 'uploading'),
  file(6, 'Signed lease (scan).pdf', 7_900_000, 'failed', {}, 'no_text'),
  file(7, 'New patient welcome deck.pptx', 5_300_000, 'ready', { access: 'shared' }),
  file(8, 'Insurance fee schedule.csv', 38_000, 'ready', { level: 'viewer' }),
  file(9, 'Emergency contacts.md', 4_000)
]

export const LIBRARY_ROWS: KbItem[] = [
  item(40, 'Continuing education', { kind: 'folder', parentId: null }),
  item(41, 'Notes', { kind: 'folder', parentId: null }),
  item(42, 'Templates', { kind: 'folder', parentId: null })
]

export const PEOPLE: KbPerson[] = [
  { userId: uuid(501), email: 'sam@harbordental.example', name: 'Sam Okafor', role: 'admin' },
  { userId: uuid(502), email: 'priya@harbordental.example', name: 'Priya Raman', role: 'member' },
  { userId: uuid(503), email: 'lucas@harbordental.example', name: 'Lucas Meyer', role: 'member' },
  { userId: uuid(504), email: 'dana@harbordental.example', name: 'Dana Whitfield', role: 'owner' }
]

const entry = (
  n: number | null,
  level: KbAccess['entries'][number]['level'],
  from: string | null
): KbAccess['entries'][number] => ({
  principalType: n === null ? 'everyone' : 'user',
  principalId: n === null ? null : uuid(n),
  email: n === null ? null : (PEOPLE.find((person) => person.userId === uuid(n))?.email ?? null),
  level,
  inherited: from !== null,
  fromItemId: from === null ? null : OPERATIONS.id,
  fromItemName: from
})

export const ACCESS: KbAccess = {
  itemId: OPERATIONS_ROWS[1].id,
  access: 'shared',
  entries: [
    entry(502, 'editor', null),
    entry(503, 'viewer', null),
    entry(501, 'manager', 'Operations'),
    entry(504, 'manager', 'Operations'),
    entry(null, 'viewer', 'Operations')
  ]
}

function result(n: number, title: string, extra: Partial<KbSearchResult>): KbSearchResult {
  return {
    chunkId: uuid(700 + n),
    itemId: OPERATIONS_ROWS[2].id,
    title,
    path: ['Operations'],
    heading: null,
    pageFrom: null,
    pageTo: null,
    chunkIndex: n,
    sectionIndex: null,
    content: '',
    score: 1 - n / 10,
    similarity: null,
    byMeaning: false,
    byKeyword: true,
    versionNo: 1,
    updatedAt: '2026-12-01T09:00:00Z',
    ...extra
  }
}

export const SEARCH_RESULTS: KbSearchResult[] = [
  result(1, 'Employee handbook 2026.pdf', {
    heading: 'Parental leave',
    pageFrom: 31,
    pageTo: 32,
    content:
      'Team members who have worked with us for twelve months or more may take up to sixteen weeks of parental leave. The first eight weeks are paid in full. Tell your office manager at least thirty days before the leave starts, or as soon as you can if the date changes. Benefits continue during leave, and you return to the same role and schedule unless you and your manager agree on a change.'
  }),
  result(2, 'Leave request form.docx', {
    path: ['People and payroll', 'Forms'],
    heading: 'How to request leave',
    content:
      'Fill in the dates and the kind of leave, then send the form to your office manager. Parental leave also needs the expected date.'
  }),
  result(3, 'Benefits overview 2026.pptx', {
    path: ['People and payroll'],
    pageFrom: 7,
    content: 'Paid leave at a glance: vacation, sick days, parental leave and bereavement leave.'
  })
]
