import { useEffect } from 'react'
import { openKnowledgePreview } from './knowledge-preview-state'

/** Opens what the CLI's `knowledge open` asks this window to show. Mount once per app window. */
export function useKnowledgePreviewRequests(): void {
  useEffect(() => window.api.orcaProfiles.octotekKnowledge.onOpenPreview(openKnowledgePreview), [])
}
