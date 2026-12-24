// OctoTEK: how knowledge.* RPC methods reach the desktop's knowledge module. The headless backend
// runs the same methods without Electron, so the desktop installs the loader and others get none.
import type * as DesktopKnowledge from './desktop-knowledge'

export type KnowledgeForRpc = Pick<
  typeof DesktopKnowledge,
  'getKnowledgeStatus' | 'withKnowledge' | 'uploadKnowledgeFile' | 'saveKnowledgeFile'
>

let loader: (() => Promise<KnowledgeForRpc>) | null = null

export function installKnowledgeForRpc(load: () => Promise<KnowledgeForRpc>): void {
  loader = load
}

/** Null on a host with no desktop sign-in, such as the headless server. */
export function knowledgeForRpc(): Promise<KnowledgeForRpc | null> {
  return loader ? loader() : Promise.resolve(null)
}
