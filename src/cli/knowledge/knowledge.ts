// OctoTEK: `knowledge` commands: the organization knowledge base for people and colleagues.
import type {
  KbItem,
  KbSearchAnswer,
  KbSection,
  KbStatus,
  KbUploadResult
} from '../../shared/octotek/knowledge'
import {
  getOptionalNonNegativeIntegerFlag,
  getOptionalPositiveIntegerFlag,
  getOptionalStringFlag,
  getRequiredStringFlag
} from '../arguments/flags'
import type { CommandHandler } from '../dispatch/dispatch'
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
  knowledgeSearchJson
} from './knowledge-format'
import { ask, localPath, print } from './knowledge-cli-calls'
import { KNOWLEDGE_IMPORT_HANDLERS } from './knowledge-import'
import { KNOWLEDGE_SOURCE_HANDLERS } from './knowledge-sources'

export const KNOWLEDGE_HANDLERS: Record<string, CommandHandler> = {
  ...KNOWLEDGE_IMPORT_HANDLERS,
  ...KNOWLEDGE_SOURCE_HANDLERS,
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
