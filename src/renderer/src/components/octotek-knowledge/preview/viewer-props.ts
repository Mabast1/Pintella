import type { KnowledgePreviewPassage } from './knowledge-preview-state'
import type { OfficeFileErrorCode } from './office-zip'

export type DocumentViewerProps = {
  bytes: Uint8Array
  /** What to show first; its `content` marks the exact words. */
  passage: KnowledgePreviewPassage | null
  onError: (code: OfficeFileErrorCode) => void
  /** Says whether the words of the passage were found in the document. */
  onMarked: (found: boolean) => void
}
