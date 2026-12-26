import { Suspense, useState } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { useKnowledgePreviewTarget } from './knowledge-preview-state'
import { useKnowledgePreviewRequests } from './use-knowledge-preview-requests'

const KnowledgePreviewSheet = lazy(() => import('./KnowledgePreviewSheet'))

/** One per app window. The panel loads with the first document and stays for its closing motion. */
export function KnowledgePreviewMount(): React.JSX.Element | null {
  useKnowledgePreviewRequests()
  const open = useKnowledgePreviewTarget() !== null
  const [used, setUsed] = useState(open)
  if (open && !used) {
    setUsed(true)
  }
  return used ? (
    <Suspense fallback={null}>
      <KnowledgePreviewSheet />
    </Suspense>
  ) : null
}
