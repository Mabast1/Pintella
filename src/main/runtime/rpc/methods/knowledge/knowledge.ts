// OctoTEK: knowledge.* for the CLI: the organization knowledge base as the signed-in owner sees it.
// Sharing, restricting, trashing and deleting stay with people in the app.
import { stat } from 'node:fs/promises'
import { KNOWLEDGE_DESTINATION_EXISTS } from '../../../../../shared/rpc-contract/knowledge/knowledge-rpc'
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
import { defineMethod } from '../../core'
import { KNOWLEDGE_IMPORT_METHODS } from './knowledge-imports'
import { KNOWLEDGE_SOURCE_METHODS, notedUse } from './knowledge-sources'
import {
  noteKnowledgeDownload,
  noteKnowledgeRead,
  noteKnowledgeSearch
} from '../../../../octotek/knowledge/knowledge-source-uses'
import { fail, forOwner, hostPath, method } from './knowledge-method-support'

const VIA = 'cli'

export const KNOWLEDGE_METHODS = [
  defineMethod({
    ...method,
    name: 'knowledge.status',
    callers: { phone: 'refused', teammate: 'refused' },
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
    callers: { phone: 'refused', teammate: 'refused' },
    params: KnowledgeSearchParams,
    handler: (params, context) =>
      forOwner(params, context, (knowledge, scope) =>
        notedUse(
          context,
          knowledge,
          scope,
          knowledge.withKnowledge(scope, (api) => api.search(params.query, params.limit ?? 8, VIA)),
          (sessionId, library, answer) => noteKnowledgeSearch(sessionId, library, answer)
        )
      )
  }),
  defineMethod({
    ...method,
    name: 'knowledge.read',
    callers: { phone: 'refused', teammate: 'refused' },
    params: KnowledgeReadParams,
    handler: (params, context) =>
      forOwner(params, context, (knowledge, scope) =>
        notedUse(
          context,
          knowledge,
          scope,
          knowledge.withKnowledge(scope, (api) =>
            api.read(
              params.itemId,
              params.chunkIndex ?? 0,
              params.before ?? 2,
              params.after ?? 4,
              VIA
            )
          ),
          (sessionId, library, section) =>
            noteKnowledgeRead(sessionId, library, section, params.chunkIndex ?? 0)
        )
      )
  }),
  defineMethod({
    ...method,
    name: 'knowledge.list',
    callers: { phone: 'refused', teammate: 'refused' },
    params: KnowledgeListParams,
    handler: (params, context) =>
      forOwner(params, context, (knowledge, scope) =>
        knowledge.withKnowledge(scope, (api) => api.list({ parentId: params.folderId ?? null }))
      )
  }),
  defineMethod({
    ...method,
    name: 'knowledge.sharedWithMe',
    callers: { phone: 'refused', teammate: 'refused' },
    params: KnowledgeCallerParams,
    handler: (params, context) =>
      forOwner(params, context, (knowledge, scope) =>
        knowledge.withKnowledge(scope, (api) => api.sharedWithMe())
      )
  }),
  defineMethod({
    ...method,
    name: 'knowledge.get',
    callers: { phone: 'refused', teammate: 'refused' },
    params: KnowledgeItemParams,
    handler: (params, context) =>
      forOwner(params, context, (knowledge, scope) =>
        knowledge.withKnowledge(scope, (api) => api.get(params.itemId))
      )
  }),
  defineMethod({
    ...method,
    name: 'knowledge.mkdir',
    callers: { phone: 'refused', teammate: 'refused' },
    params: KnowledgeMkdirParams,
    handler: (params, context) =>
      forOwner(params, context, (knowledge, scope) =>
        knowledge.withKnowledge(scope, (api) => api.createFolder(params.parentId, params.name))
      )
  }),
  defineMethod({
    ...method,
    name: 'knowledge.upload',
    callers: { phone: 'refused', teammate: 'refused' },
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
    callers: { phone: 'refused', teammate: 'refused' },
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
        return notedUse(
          context,
          knowledge,
          scope,
          knowledge.saveKnowledgeFile(scope, params.itemId, params.destinationPath),
          async (sessionId, library) => {
            const item = await knowledge.withKnowledge(scope, (api) => api.get(params.itemId))
            if (item.ok) {
              noteKnowledgeDownload(sessionId, library, item.value)
            }
          }
        )
      })
  }),
  ...KNOWLEDGE_SOURCE_METHODS,
  ...KNOWLEDGE_IMPORT_METHODS
]
