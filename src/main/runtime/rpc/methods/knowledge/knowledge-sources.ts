// OctoTEK: which documents a chat used, remembered as its agent asks for them, and showing one in the app.
import type { KbResult } from '../../../../../shared/octotek/knowledge'
import type { KbSourceDocument } from '../../../../../shared/octotek/knowledge-sources'
import {
  KNOWLEDGE_IN_TRASH,
  KNOWLEDGE_NO_CHAT,
  KNOWLEDGE_NO_WINDOW,
  KNOWLEDGE_NOT_A_FILE,
  KNOWLEDGE_PASSAGE_NOT_FOUND
} from '../../../../../shared/rpc-contract/knowledge/knowledge-rpc'
import {
  KnowledgeCallerParams,
  KnowledgeOpenParams
} from '../../../../../shared/rpc-contract/knowledge/knowledge-params'
import type { KnowledgeForRpc } from '../../../../octotek/knowledge/knowledge-rpc-slot'
import { sessionCallerOf } from '../../../orchestration/addressing/orchestration-caller-identity'
import { defineMethod, type RpcContext } from '../../core'
import { fail, forOwner, method, type Scope } from './knowledge-method-support'

const chatOf = (context: RpcContext): string | undefined =>
  sessionCallerOf(context.orchestrationCaller)?.sessionId

/** Remembers what a chat's agent just got, for the sources under its reply; never fails the call. */
export async function notedUse<T>(
  context: RpcContext,
  knowledge: Pick<KnowledgeForRpc, 'knowledgeOrgId'>,
  scope: Scope,
  call: Promise<KbResult<T>>,
  note: (
    sessionId: string,
    library: Pick<KbSourceDocument, 'orgId' | 'scope'>,
    value: T
  ) => void | Promise<void>
): Promise<KbResult<T>> {
  const result = await call
  const sessionId = chatOf(context)
  if (result.ok && sessionId) {
    try {
      const orgId = await knowledge.knowledgeOrgId(scope)
      if (orgId) {
        await note(sessionId, { orgId, scope }, result.value)
      }
    } catch (error) {
      console.warn('[octotek-knowledge] could not remember a source', error)
    }
  }
  return result
}

export const KNOWLEDGE_SOURCE_METHODS = [
  defineMethod({
    ...method,
    name: 'knowledge.sources',
    callers: { phone: 'refused', teammate: 'refused' },
    params: KnowledgeCallerParams,
    handler: (params, context) =>
      forOwner(params, context, async () => {
        const sessionId = chatOf(context)
        const { getStructuredAgentSessionHost } =
          await import('../../../../native-chat/agent-session-wire/host/structured-agent-session-registry')
        const host = getStructuredAgentSessionHost()
        if (!sessionId || !host) {
          return fail(KNOWLEDGE_NO_CHAT)
        }
        const { knowledgeSourcesOfChat } =
          await import('../../../../octotek/knowledge/knowledge-source-notes')
        return { ok: true, value: await knowledgeSourcesOfChat(host, sessionId) }
      })
  }),
  defineMethod({
    ...method,
    name: 'knowledge.open',
    callers: { phone: 'refused', teammate: 'refused' },
    params: KnowledgeOpenParams,
    handler: (params, context) =>
      forOwner(params, context, async (knowledge, scope) => {
        // From another computer the person is not in front of this window.
        if (context.pairedDeviceId !== undefined) {
          return fail(KNOWLEDGE_NO_WINDOW)
        }
        const { itemId, chunkIndex } = params
        const item = await knowledge.withKnowledge(scope, (api) => api.get(itemId))
        if (!item.ok) {
          return item
        }
        if (item.value.kind !== 'file') {
          return fail(KNOWLEDGE_NOT_A_FILE)
        }
        if (item.value.trashedAt !== null) {
          return fail(KNOWLEDGE_IN_TRASH)
        }
        const passages: KbSourceDocument['passages'] = []
        if (chunkIndex !== undefined) {
          const section = await knowledge.withKnowledge(scope, (api) =>
            api.read(itemId, chunkIndex, 0, 0, 'cli')
          )
          if (!section.ok) {
            return section
          }
          const passage = section.value.passages.find((each) => each.chunkIndex === chunkIndex)
          if (!passage) {
            return fail(KNOWLEDGE_PASSAGE_NOT_FOUND)
          }
          const { heading, pageFrom, pageTo } = passage
          passages.push({ chunkIndex, heading, pageFrom, pageTo })
        }
        const { orgId, name: title, path = [] } = item.value
        const document = { orgId, scope, itemId, title, path, passages }
        return knowledge.openPreview(document)
          ? { ok: true, value: document }
          : fail(KNOWLEDGE_NO_WINDOW)
      })
  })
]
