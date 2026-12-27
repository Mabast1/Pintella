// OctoTEK: opens the folder of one file, on the page or asked for by the document preview.
import { useCallback, useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import type { KbScope } from '../../../../shared/octotek/knowledge-bridge'
import { kb, kbTrailTo, type KbCrumb } from './knowledge-client'
import { kbErrorText } from './knowledge-labels'
import { requestKnowledgeReveal } from './preview/knowledge-preview-state'

export function useKnowledgeReveal(
  scope: KbScope,
  asked: string | null,
  show: (trail: KbCrumb[], itemId: string) => void
): void {
  const t = useTranslate()
  const showRef = useRef(show)
  useEffect(() => {
    showRef.current = show
  })
  const reveal = useCallback(
    async (itemId: string) => {
      const found = await kb().get(scope, itemId)
      if (!found.ok) {
        toast.error(kbErrorText(found.error, t))
        return
      }
      showRef.current(await kbTrailTo(scope, found.value), found.value.id)
    },
    [scope, t]
  )
  useEffect(() => {
    if (asked) {
      requestKnowledgeReveal(null)
      void reveal(asked)
    }
  }, [asked, reveal])
}
