// OctoTEK: how knowledge.* RPC methods reach the desktop's knowledge module. The headless backend
// runs the same methods without Electron, so the desktop installs the loader and others get none.
import type * as DesktopKnowledge from './desktop-knowledge'
import type { KbSourceDocument } from '../../../shared/octotek/knowledge-sources'
import type * as DesktopKnowledgeImports from './desktop-knowledge-imports'

export type KnowledgeForRpc = Pick<
  typeof DesktopKnowledge,
  | 'getKnowledgeStatus'
  | 'knowledgeOrgId'
  | 'withKnowledge'
  | 'uploadKnowledgeFile'
  | 'saveKnowledgeFile'
> & {
  /** Shows a document in the app window the person used last; false when no window is open. */
  openPreview: (document: KbSourceDocument) => boolean
  imports: Pick<
    typeof DesktopKnowledgeImports,
    | 'planImport'
    | 'startImport'
    | 'importJob'
    | 'importJobReport'
    | 'cancelImportJob'
    | 'listImports'
    | 'getImport'
  >
}

let loader: (() => Promise<KnowledgeForRpc>) | null = null

export function installKnowledgeForRpc(load: () => Promise<KnowledgeForRpc>): void {
  loader = load
}

/** Null on a host with no desktop sign-in, such as the headless server. */
export function knowledgeForRpc(): Promise<KnowledgeForRpc | null> {
  return loader ? loader() : Promise.resolve(null)
}
