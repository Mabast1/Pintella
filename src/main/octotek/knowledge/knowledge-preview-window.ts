import {
  KNOWLEDGE_OPEN_PREVIEW_EVENT,
  type KbSourceDocument
} from '../../../shared/octotek/knowledge-sources'
import { sendToFocusedFullWindow } from '../../window/app-window-routing'

/** Never brings the window forward: an agent asks for this, and the person may be typing elsewhere. */
export function openPreview(document: KbSourceDocument): boolean {
  return sendToFocusedFullWindow(KNOWLEDGE_OPEN_PREVIEW_EVENT, document)
}
