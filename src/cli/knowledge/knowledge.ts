// OctoTEK: `knowledge` commands: the organization knowledge base for people and colleagues.
import { readInjectedBotToken } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import type {
  KbItem,
  KbResult,
  KbSearchAnswer,
  KbSection,
  KbStatus,
  KbUploadResult
} from '../../shared/octotek/knowledge'
import { KNOWLEDGE_HOST_FILES_ONLY } from '../../shared/rpc-contract/knowledge/knowledge-rpc'
import { resolveCallerFilePath } from '../arguments/caller-file-path'
import {
  getOptionalNonNegativeIntegerFlag,
  getOptionalPositiveIntegerFlag,
  getOptionalStringFlag,
  getRequiredStringFlag
} from '../arguments/flags'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import {
  QUOTED_DOCUMENT_NOTE,
  formatKnowledgeItem,
  formatKnowledgeList,
  formatKnowledgeRead,
  formatKnowledgeSearch,
  formatKnowledgeStatus,
  formatKnowledgeUpload,
  knowledgeReadJson,
  knowledgeRefusalMessage,
  knowledgeSearchJson
} from './knowledge-format'

/** `--private`, and the colleague's run when one calls: the host checks whom it works for. */
function caller(ctx: HandlerContext): { private?: true; botToken?: string } {
  const botToken = ctx.client.isRemote ? undefined : readInjectedBotToken()
  return {
    ...(ctx.flags.get('private') === true ? { private: true as const } : {}),
    ...(botToken ? { botToken } : {})
  }
}

/** Calls one knowledge method; a refusal code becomes a failure with a plain sentence. */
async function ask<T>(ctx: HandlerContext, method: string, params: object = {}) {
  const response = await ctx.client.call<KbResult<T>>(method, { ...caller(ctx), ...params })
  const result = response.result
  if (!result.ok) {
    throw new RuntimeClientError(result.error, knowledgeRefusalMessage(result.error))
  }
  return { ...response, result: result.value }
}

/** A path on this computer; the host reads and writes files itself, so a remote host cannot. */
function localPath(ctx: HandlerContext, flag: string): string {
  const path = getRequiredStringFlag(ctx.flags, flag)
  if (ctx.client.isRemote) {
    throw new RuntimeClientError(
      KNOWLEDGE_HOST_FILES_ONLY,
      knowledgeRefusalMessage(KNOWLEDGE_HOST_FILES_ONLY)
    )
  }
  return resolveCallerFilePath(path, ctx.cwd)
}

/** Human output as formatted; `--json` as `json` shapes it, so quoted text is named as such. */
function print<T>(
  ctx: HandlerContext,
  response: Awaited<ReturnType<typeof ask<T>>>,
  format: (value: T) => string,
  json?: (value: T) => unknown
): void {
  if (ctx.json && json) {
    printResult({ ...response, result: json(response.result) }, true, () => '')
    return
  }
  printResult(response, ctx.json, format)
}

export const KNOWLEDGE_HANDLERS: Record<string, CommandHandler> = {
  'knowledge status': async (ctx) => {
    print(ctx, await ask<KbStatus>(ctx, 'knowledge.status'), formatKnowledgeStatus)
  },
  'knowledge search': async (ctx) => {
    const query = getRequiredStringFlag(ctx.flags, 'question').trim()
    if (!query) {
      throw new RuntimeClientError('invalid_argument', 'The search cannot be blank.')
    }
    const limit = getOptionalPositiveIntegerFlag(ctx.flags, 'limit')
    const response = await ask<KbSearchAnswer>(ctx, 'knowledge.search', {
      query,
      ...(limit ? { limit: Math.min(limit, 20) } : {})
    })
    print(ctx, response, formatKnowledgeSearch, knowledgeSearchJson)
  },
  'knowledge read': async (ctx) => {
    const chunkIndex = getOptionalNonNegativeIntegerFlag(ctx.flags, 'at')
    const before = getOptionalNonNegativeIntegerFlag(ctx.flags, 'before')
    const after = getOptionalNonNegativeIntegerFlag(ctx.flags, 'after')
    const response = await ask<KbSection>(ctx, 'knowledge.read', {
      itemId: getRequiredStringFlag(ctx.flags, 'item'),
      // Without --at, reading starts at the top of the document.
      ...(chunkIndex === undefined ? { before: 0 } : { chunkIndex }),
      ...(before === undefined ? {} : { before: Math.min(before, 20) }),
      ...(after === undefined ? {} : { after: Math.min(after, 20) })
    })
    print(ctx, response, formatKnowledgeRead, knowledgeReadJson)
  },
  'knowledge list': async (ctx) => {
    const folderId = getOptionalStringFlag(ctx.flags, 'folder')
    const items = await ask<KbItem[]>(ctx, 'knowledge.list', folderId ? { folderId } : {})
    // The top level also shows what was shared with the person from folders they cannot open.
    const shared = folderId ? [] : (await ask<KbItem[]>(ctx, 'knowledge.sharedWithMe')).result
    const listing = { ...items, result: { items: items.result, shared } }
    print(ctx, listing, formatKnowledgeList, (value) => ({ note: QUOTED_DOCUMENT_NOTE, ...value }))
  },
  'knowledge get': async (ctx) => {
    const itemId = getRequiredStringFlag(ctx.flags, 'item')
    print(ctx, await ask<KbItem>(ctx, 'knowledge.get', { itemId }), formatKnowledgeItem)
  },
  'knowledge mkdir': async (ctx) => {
    const response = await ask<KbItem>(ctx, 'knowledge.mkdir', {
      name: getRequiredStringFlag(ctx.flags, 'folder-name'),
      parentId: getRequiredStringFlag(ctx.flags, 'in')
    })
    print(ctx, response, (item) => `Created folder ${item.id}.`)
  },
  'knowledge upload': async (ctx) => {
    const parentId = getOptionalStringFlag(ctx.flags, 'to')
    const replaceItemId = getOptionalStringFlag(ctx.flags, 'replace')
    if ((parentId === undefined) === (replaceItemId === undefined)) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Name where the file goes: --to <folderId> for a new file, or --replace <itemId> for a new version. Use one of them.'
      )
    }
    const response = await ask<KbUploadResult>(ctx, 'knowledge.upload', {
      filePath: localPath(ctx, 'file'),
      ...(parentId ? { parentId } : { replaceItemId })
    })
    print(ctx, response, formatKnowledgeUpload)
  },
  'knowledge download': async (ctx) => {
    const response = await ask<{ path: string; bytes: number }>(ctx, 'knowledge.download', {
      itemId: getRequiredStringFlag(ctx.flags, 'item'),
      destinationPath: localPath(ctx, 'out')
    })
    print(ctx, response, (saved) => `Saved ${saved.bytes} bytes to ${saved.path}`)
  }
}
