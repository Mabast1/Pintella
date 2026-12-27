// OctoTEK: params of the knowledge.* RPC methods the CLI calls for people and colleagues.
import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

/** `private` picks the person's own library; `botToken` names the calling colleague's run. */
const caller = () => ({
  private: z.boolean().optional(),
  botToken: z.string().max(512).optional()
})
const itemId = () => z.string().min(1).max(128)
const filePath = () => z.string().min(1).max(32_768)

export const KnowledgeCallerParams = lazyZodSchema(() => z.object({ ...caller() }))

export const KnowledgeSearchParams = lazyZodSchema(() =>
  z.object({
    ...caller(),
    query: z.string().trim().min(1).max(2_000),
    limit: z.number().int().min(1).max(20).optional()
  })
)

export const KnowledgeReadParams = lazyZodSchema(() =>
  z.object({
    ...caller(),
    itemId: itemId(),
    chunkIndex: z.number().int().min(0).optional(),
    before: z.number().int().min(0).max(20).optional(),
    after: z.number().int().min(0).max(20).optional()
  })
)

export const KnowledgeListParams = lazyZodSchema(() =>
  z.object({ ...caller(), folderId: itemId().optional() })
)

export const KnowledgeItemParams = lazyZodSchema(() => z.object({ ...caller(), itemId: itemId() }))

export const KnowledgeOpenParams = lazyZodSchema(() =>
  z.object({ ...caller(), itemId: itemId(), chunkIndex: z.number().int().min(0).optional() })
)

export const KnowledgeMkdirParams = lazyZodSchema(() =>
  z.object({ ...caller(), parentId: itemId(), name: z.string().trim().min(1).max(255) })
)

export const KnowledgeUploadParams = lazyZodSchema(() =>
  z
    .object({
      ...caller(),
      filePath: filePath(),
      parentId: itemId().optional(),
      replaceItemId: itemId().optional()
    })
    .refine((params) => (params.parentId === undefined) !== (params.replaceItemId === undefined), {
      message: 'Name a folder to upload into, or a file to replace, not both.'
    })
)

export const KnowledgeDownloadParams = lazyZodSchema(() =>
  z.object({ ...caller(), itemId: itemId(), destinationPath: filePath() })
)

export const KnowledgeImportPlanParams = lazyZodSchema(() =>
  z.object({ ...caller(), sourcePath: filePath(), targetId: itemId() })
)

export const KnowledgeImportStartParams = lazyZodSchema(() =>
  z.object({ ...caller(), planId: itemId() })
)

export const KnowledgeImportJobParams = lazyZodSchema(() =>
  z.object({ ...caller(), jobId: itemId() })
)

export const KnowledgeImportStatusParams = lazyZodSchema(() =>
  z.object({ ...caller(), importId: itemId() })
)
