import { describe, expect, it } from 'vitest'
import { KB_IMPORT_REASONS } from '../../shared/octotek/knowledge-imports'
import { importReasonText } from './knowledge-import-format'

describe('importReasonText', () => {
  it('has its own sentence for every reason the service or the app can give', () => {
    for (const reason of KB_IMPORT_REASONS) {
      expect(importReasonText(reason), reason).not.toContain('Not imported (')
    }
    expect(importReasonText('brand_new_code')).toBe('Not imported (brand_new_code)')
  })
})
