// OctoTEK: what every knowledge.* method shares: the owner gate and the rule for file paths.
import { isAbsolute } from 'node:path'
import type { KbResult } from '../../../../../shared/octotek/knowledge'
import {
  KNOWLEDGE_HOST_FILES_ONLY,
  KNOWLEDGE_OWNER_ONLY
} from '../../../../../shared/rpc-contract/knowledge/knowledge-rpc'
import type { RpcContext } from '../../core'
import {
  knowledgeForRpc,
  type KnowledgeForRpc as Knowledge
} from '../../../../octotek/knowledge/knowledge-rpc-slot'

export type Scope = 'organization' | 'private'
type Caller = { private?: boolean; botToken?: string }

export const fail = <T>(error: string): KbResult<T> => ({ ok: false, error })

export async function forOwner<T>(
  params: Caller,
  context: RpcContext,
  run: (knowledge: Knowledge, scope: Scope) => Promise<KbResult<T>>
): Promise<KbResult<T>> {
  const { knowledgeCallerWorksForOwner } = await import('./knowledge-owner-gate')
  if (!(await knowledgeCallerWorksForOwner(params, context))) {
    return fail(KNOWLEDGE_OWNER_ONLY)
  }
  // The desktop installs it; a host without one (the headless server) has no knowledge to read.
  const knowledge = await knowledgeForRpc()
  return knowledge
    ? run(knowledge, params.private ? 'private' : 'organization')
    : fail('not_available')
}

/** A path names a file on this computer, so only a caller on this computer may send one. */
export const hostPath = (path: string, context: RpcContext): string | null =>
  context.pairedDeviceId !== undefined
    ? KNOWLEDGE_HOST_FILES_ONLY
    : isAbsolute(path)
      ? null
      : 'invalid_request'

export const method = { permission: 'workspace', share: 'not-shared' } as const
