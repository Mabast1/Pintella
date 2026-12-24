import { describe, expect, it } from 'vitest'
import { KB_IMPORT_REASONS } from '../../../../shared/octotek/knowledge-imports'
import type { Translate } from '@/i18n/use-translate'
import { kbImportReasonText } from './knowledge-import-labels'

describe('kbImportReasonText', () => {
  it('has its own sentence for every reason, and never shows the code', () => {
    const t: Translate = (_key: string, fallback?: unknown) => String(fallback)
    const other = kbImportReasonText('not_a_reason', t)
    for (const reason of KB_IMPORT_REASONS) {
      expect(kbImportReasonText(reason, t), reason).not.toBe(other)
      expect(kbImportReasonText(reason, t), reason).not.toContain('_')
    }
  })
})
