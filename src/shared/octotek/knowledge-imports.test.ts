import { describe, expect, it } from 'vitest'
import {
  KB_IMPORT_MAX_BODY_BYTES,
  KB_IMPORT_MAX_ENTRIES,
  batchKbImportEntries,
  batchKbImportLocalSkips,
  combineKbImportPlans,
  groupKbImports,
  kbImportPartName,
  parseKbImportPartName,
  type KbImport,
  type KbImportPlan,
  type KbImportTotals
} from './knowledge-imports'

const entries = (count: number, name = (index: number) => `Docs/file-${index}.txt`) =>
  Array.from({ length: count }, (_, index) => ({ path: name(index), bytes: 10 }))

const totals = (over: Partial<KbImportTotals>): KbImportTotals => ({
  foldersCreated: 0,
  filesPlanned: 0,
  filesWaiting: 0,
  filesProcessing: 0,
  filesDone: 0,
  filesFailed: 0,
  filesSkipped: 0,
  bytesPlanned: 0,
  ...over
})

const row = (id: string, sourceName: string, over: Partial<KbImport> = {}): KbImport => ({
  id,
  orgId: 'org',
  targetItemId: 'folder',
  sourceKind: 'folder',
  sourceName,
  status: 'done',
  totals: totals({ filesPlanned: 10, filesDone: 9, filesFailed: 1 }),
  createdBy: 'user-1',
  createdByEmail: 'sam@example.com',
  createdAt: '2026-12-24T10:00:00Z',
  updatedAt: '2026-12-24T10:05:00Z',
  finishedAt: '2026-12-24T10:05:00Z',
  ...over
})

describe('batchKbImportEntries', () => {
  it('splits a big folder into consecutive imports of up to 2,000 files, in order', () => {
    const all = entries(4_500)
    const batches = batchKbImportEntries(all)
    expect(batches.map((batch) => batch.length)).toEqual([2_000, 2_000, 500])
    expect(batches.flat()).toEqual(all)
    expect(batchKbImportEntries(entries(KB_IMPORT_MAX_ENTRIES))).toHaveLength(1)
    expect(batchKbImportEntries([])).toEqual([])
  })

  it('also splits when the request would grow past the size the service takes', () => {
    const long = 'é'.repeat(900)
    const batches = batchKbImportEntries(entries(4_000, (index) => `${long}/${index}.txt`))
    expect(batches.length).toBeGreaterThan(2)
    for (const batch of batches) {
      expect(batch.length).toBeLessThanOrEqual(KB_IMPORT_MAX_ENTRIES)
      expect(Buffer.byteLength(JSON.stringify(batch))).toBeLessThan(
        KB_IMPORT_MAX_BODY_BYTES + 100_000
      )
    }
    expect(batches.flat()).toHaveLength(4_000)
  })
})

describe('part names', () => {
  it('round trip, and leave a single import and look-alike names alone', () => {
    expect(kbImportPartName('Policies', 1, 1)).toBe('Policies')
    expect(parseKbImportPartName(kbImportPartName('Policies', 2, 3))).toEqual({
      name: 'Policies',
      part: 2,
      parts: 3
    })
    expect(parseKbImportPartName('Plan (part 1)')).toEqual({
      name: 'Plan (part 1)',
      part: 1,
      parts: 1
    })
    const long = kbImportPartName('x'.repeat(400), 12, 12)
    expect(long.length).toBeLessThanOrEqual(200)
    expect(parseKbImportPartName(long).part).toBe(12)
  })
})

describe('combineKbImportPlans', () => {
  it('adds the totals and counts a folder two parts share once', () => {
    const plan = (
      folders: string[],
      upload: number,
      skipped: number,
      wider = false
    ): KbImportPlan => ({
      foldersToCreate: folders,
      files: [{ path: `${folders[0]}/a.txt`, action: 'upload' }],
      totals: {
        foldersToCreate: folders.length,
        filesToUpload: upload,
        filesSkipped: skipped,
        bytesToUpload: upload * 100
      },
      audience: null,
      widerThanStarter: wider
    })
    const combined = combineKbImportPlans([
      plan(['Docs', 'Docs/HR'], 1_990, 10),
      plan(['Docs', 'Docs/Legal'], 400, 3, true)
    ])
    expect(combined.totals).toEqual({
      foldersToCreate: 3,
      filesToUpload: 2_390,
      filesToReplace: 0,
      filesSkipped: 13,
      bytesToUpload: 239_000
    })
    expect(combined.foldersToCreate).toEqual(['Docs', 'Docs/HR', 'Docs/Legal'])
    expect(combined.files).toHaveLength(2)
    expect(combined.widerThanStarter).toBe(true)
  })
})

describe('batchKbImportLocalSkips', () => {
  it('spreads local skips over the parts, at most 2,000 a part, and drops what no part can carry', () => {
    const skips = Array.from({ length: 4_500 }, (_, index) => ({
      path: `Docs/link-${index}`,
      reason: 'link'
    }))
    const two = batchKbImportLocalSkips(skips, 2)
    expect(two.map((batch) => batch.length)).toEqual([2_000, 2_000])
    expect(two[1][0].path).toBe('Docs/link-2000')
    expect(batchKbImportLocalSkips(skips.slice(0, 3), 2).map((batch) => batch.length)).toEqual([
      3, 0
    ])
  })
})

describe('groupKbImports', () => {
  it('shows the parts of one import as one, with added totals', () => {
    const groups = groupKbImports([
      row('c', 'Policies (part 3 of 3)', { status: 'running', finishedAt: null }),
      row('b', 'Policies (part 2 of 3)'),
      row('a', 'Policies (part 1 of 3)', { createdAt: '2026-12-24T09:00:00Z' }),
      row('z', 'Handbook.zip', { sourceKind: 'zip' })
    ])
    expect(groups).toHaveLength(2)
    expect(groups[0]).toMatchObject({
      ids: ['a', 'b', 'c'],
      sourceName: 'Policies',
      status: 'running',
      createdAt: '2026-12-24T09:00:00Z',
      finishedAt: null
    })
    expect(groups[0].totals).toMatchObject({ filesPlanned: 30, filesDone: 27, filesFailed: 3 })
    expect(groups[1]).toMatchObject({ ids: ['z'], sourceName: 'Handbook.zip', status: 'done' })
  })

  it('keeps two runs of the same folder apart, and marks a run that stopped early', () => {
    const groups = groupKbImports([
      row('n2', 'Policies (part 2 of 2)'),
      row('n1', 'Policies (part 1 of 2)'),
      row('o1', 'Policies (part 1 of 2)'),
      row('other', 'Policies (part 1 of 2)', { createdBy: 'user-2' })
    ])
    expect(groups.map((group) => [group.ids, group.status])).toEqual([
      [['n1', 'n2'], 'done'],
      [['o1'], 'canceled'],
      [['other'], 'canceled']
    ])
  })
})
