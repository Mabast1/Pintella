import { describe, expect, it } from 'vitest'
import { KB_IMPORT_REASONS } from '../../shared/octotek/knowledge-imports'
import { formatImportPlan, importReasonText } from './knowledge-import-format'

describe('importReasonText', () => {
  it('has its own sentence for every reason the service or the app can give', () => {
    for (const reason of KB_IMPORT_REASONS) {
      expect(importReasonText(reason), reason).not.toContain('Not imported (')
    }
    expect(importReasonText('brand_new_code')).toBe('Not imported (brand_new_code)')
  })
})

describe('formatImportPlan', () => {
  const preview = {
    planId: 'p',
    sourceKind: 'folder' as const,
    sourceName: 'Policies',
    targetId: 't',
    foldersToCreate: 1,
    folderExamples: ['Policies'],
    filesToUpload: 2_318,
    filesToReplace: 0,
    bytesToUpload: 10,
    filesSkipped: 0,
    skipped: [],
    audience: null,
    parts: 1
  }

  it('says nothing was changed only for a dry run', () => {
    expect(formatImportPlan(preview)).toContain('Nothing was changed.')
    const real = formatImportPlan(preview, false)
    expect(real).not.toContain('Nothing was changed')
    expect(real).toContain('Files to upload: 2,318')
  })
})
