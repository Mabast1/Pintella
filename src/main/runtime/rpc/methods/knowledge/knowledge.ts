// OctoTEK: knowledge.* for the CLI: the organization knowledge base as the signed-in owner sees it.
// Sharing, restricting, trashing and deleting stay with people in the app.
import { stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import type { KbResult } from '../../../../../shared/octotek/knowledge'
import {
  KNOWLEDGE_DESTINATION_EXISTS,
  KNOWLEDGE_HOST_FILES_ONLY,
  KNOWLEDGE_OWNER_ONLY
} from '../../../../../shared/rpc-contract/knowledge/knowledge-rpc'
import {
  KnowledgeCallerParams,
  KnowledgeDownloadParams,
  KnowledgeItemParams,
  KnowledgeListParams,
  KnowledgeMkdirParams,
  KnowledgeReadParams,
  KnowledgeSearchParams,
  KnowledgeUploadParams
} from '../../../../../shared/rpc-contract/knowledge/knowledge-params'
import { defineMethod, type RpcContext } from '../../core'
import {
  knowledgeForRpc,
  type KnowledgeForRpc as Knowledge
} from '../../../../octotek/knowledge/knowledge-rpc-slot'

type Scope = 'organization' | 'private'
type Caller = { private?: boolean; botToken?: string }

const VIA = 'cli'
const fail = <T>(error: string): KbResult<T> => ({ ok: false, error })

async function forOwner<T>(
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
const hostPath = (path: string, context: RpcContext): string | null =>
  context.pairedDeviceId !== undefined
    ? KNOWLEDGE_HOST_FILES_ONLY
    : isAbsolute(path)
      ? null
      : 'invalid_request'

const method = { permission: 'workspace', share: 'not-shared' } as const

export const KNOWLEDGE_METHODS = [
  defineMethod({
    ...method,
    name: 'knowledge.status',
    params: KnowledgeCallerParams,
    handler: (params, context) =>
      forOwner(params, context, async (knowledge, scope) => ({
        ok: true,
        value: await knowledge.getKnowledgeStatus(scope)
      }))
  }),
  defineMethod({
    ...method,
    name: 'knowledge.search',
    params: KnowledgeSearchParams,
    handler: (params, context) =>
      forOwner(params, context, (knowledge, scope) =>
        knowledge.withKnowledge(scope, (api) => api.search(params.query, params.limit ?? 8, VIA))
      )
  }),
  defineMethod({
    ...method,
    name: 'knowledge.read',
    params: KnowledgeReadParams,
    handler: (params, context) =>
      forOwner(params, context, (knowledge, scope) =>
        knowledge.withKnowledge(scope, (api) =>
          api.read(
            params.itemId,
            params.chunkIndex ?? 0,
            params.before ?? 2,
            params.after ?? 4,
            VIA
          )
        )
      )
  }),
  defineMethod({
    ...method,
    name: 'knowledge.list',
    params: KnowledgeListParams,
    handler: (params, context) =>
      forOwner(params, context, (knowledge, scope) =>
        knowledge.withKnowledge(scope, (api) => api.list({ parentId: params.folderId ?? null }))
      )
  }),
  defineMethod({
    ...method,
    name: 'knowledge.sharedWithMe',
    params: KnowledgeCallerParams,
    handler: (params, context) =>
      forOwner(params, context, (knowledge, scope) =>
        knowledge.withKnowledge(scope, (api) => api.sharedWithMe())
      )
  }),
  defineMethod({
    ...method,
    name: 'knowledge.get',
    params: KnowledgeItemParams,
    handler: (params, context) =>
      forOwner(params, context, (knowledge, scope) =>
        knowledge.withKnowledge(scope, (api) => api.get(params.itemId))
      )
  }),
  defineMethod({
    ...method,
    name: 'knowledge.mkdir',
    params: KnowledgeMkdirParams,
    handler: (params, context) =>
      forOwner(params, context, (knowledge, scope) =>
        knowledge.withKnowledge(scope, (api) => api.createFolder(params.parentId, params.name))
      )
  }),
  defineMethod({
    ...method,
    name: 'knowledge.upload',
    params: KnowledgeUploadParams,
    handler: (params, context) =>
      forOwner(params, context, async (knowledge, scope) => {
        const refusal = hostPath(params.filePath, context)
        const target = params.replaceItemId
          ? { itemId: params.replaceItemId }
          : params.parentId
            ? { parentId: params.parentId }
            : null
        return refusal || !target
          ? fail(refusal ?? 'invalid_request')
          : knowledge.uploadKnowledgeFile(scope, target, params.filePath)
      })
  }),
  defineMethod({
    ...method,
    name: 'knowledge.download',
    params: KnowledgeDownloadParams,
    handler: (params, context) =>
      forOwner(params, context, async (knowledge, scope) => {
        const refusal = hostPath(params.destinationPath, context)
        if (refusal) {
          return fail(refusal)
        }
        // Never writes over a file that is already there.
        if (await stat(params.destinationPath).catch(() => null)) {
          return fail(KNOWLEDGE_DESTINATION_EXISTS)
        }
        return knowledge.saveKnowledgeFile(scope, params.itemId, params.destinationPath)
      })
  })
]
