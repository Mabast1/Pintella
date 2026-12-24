// OctoTEK: params of the knowledge.* RPC methods the CLI calls for people and colleagues.
import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

/** `private` picks the person's own library; `botToken` names the calling colleague's run. */
const Caller = {
  private: z.boolean().optional(),
  botToken: z.string().max(512).optional()
}
const ItemId = z.string().min(1).max(128)
const FilePath = z.string().min(1).max(32_768)

export const KnowledgeCallerParams = lazyZodSchema(() => z.object({ ...Caller }))

export const KnowledgeSearchParams = lazyZodSchema(() =>
  z.object({
    ...Caller,
    query: z.string().trim().min(1).max(2_000),
    limit: z.number().int().min(1).max(20).optional()
  })
)

export const KnowledgeReadParams = lazyZodSchema(() =>
  z.object({
    ...Caller,
    itemId: ItemId,
    chunkIndex: z.number().int().min(0).optional(),
    before: z.number().int().min(0).max(20).optional(),
    after: z.number().int().min(0).max(20).optional()
  })
)

export const KnowledgeListParams = lazyZodSchema(() =>
  z.object({ ...Caller, folderId: ItemId.optional() })
)

export const KnowledgeItemParams = lazyZodSchema(() => z.object({ ...Caller, itemId: ItemId }))

export const KnowledgeMkdirParams = lazyZodSchema(() =>
  z.object({ ...Caller, parentId: ItemId, name: z.string().trim().min(1).max(255) })
)

export const KnowledgeUploadParams = lazyZodSchema(() =>
  z
    .object({
      ...Caller,
      filePath: FilePath,
      parentId: ItemId.optional(),
      replaceItemId: ItemId.optional()
    })
    .refine((params) => (params.parentId === undefined) !== (params.replaceItemId === undefined), {
      message: 'Name a folder to upload into, or a file to replace, not both.'
    })
)

export const KnowledgeDownloadParams = lazyZodSchema(() =>
  z.object({ ...Caller, itemId: ItemId, destinationPath: FilePath })
)
