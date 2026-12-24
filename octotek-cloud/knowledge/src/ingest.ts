import { chunkBlocks, embeddingText } from './chunk'
import { EmbedError, vectorLiteral, type Embedder } from './embed'
import { KbError, UpstreamError } from './errors'
import { ParseError, parseFile } from './parse'
import type { Blobs } from './storage'
import type { Database } from './supabase'

export type IngestDeps = { db: Database; blobs: Blobs; embedder: Embedder }

type Claim =
  | { claimed: false; reason: string }
  | {
      claimed: true
      orgId: string
      itemId: string
      versionId: string
      storageKey: string
      extension: string
      name: string
      attempt: number
    }

export type IngestResult =
  | { status: 'ready'; chunks: number; pages: number | null }
  | { status: 'failed'; code: string }
  | { status: 'skipped'; reason: string }

// Small enough that one request to the database stays well under a megabyte.
const BATCH = 40

/**
 * Reads one uploaded version into searchable passages. Safe to run twice: the claim refuses a
 * second run while one is going, and stored passages replace themselves by position. A file
 * that cannot be read is marked failed for good; anything that may pass is thrown, so the
 * queue tries again later.
 */
export async function processVersion(deps: IngestDeps, versionId: string): Promise<IngestResult> {
  const { db, blobs, embedder } = deps
  const claim = await db.asService<Claim>('octotek_kb_worker_claim', { p_version: versionId })
  if (!claim.claimed) {
    return { status: 'skipped', reason: claim.reason }
  }
  const fail = async (code: string): Promise<IngestResult> => {
    await db.asService('octotek_kb_worker_fail', { p_version: versionId, p_code: code })
    return { status: 'failed', code }
  }
  try {
    const bytes = await blobs.get(claim.storageKey)
    if (!bytes) {
      return await fail('file_missing')
    }
    const parsed = await parseFile(claim.extension, bytes)
    const chunks = chunkBlocks(parsed.blocks)
    if (chunks.length === 0) {
      return await fail('no_text')
    }
    for (let start = 0; start < chunks.length; start += BATCH) {
      const batch = chunks.slice(start, start + BATCH)
      const vectors = await embedder.embedDocument(
        batch.map((chunk) => embeddingText(claim.name, chunk))
      )
      await db.asService('octotek_kb_worker_chunks_put', {
        p_version: versionId,
        p_model: embedder.model,
        p_chunks: batch.map((chunk, index) => ({
          index: chunk.index,
          section: chunk.section,
          pageFrom: chunk.pageFrom,
          pageTo: chunk.pageTo,
          heading: chunk.heading,
          content: chunk.content,
          tokens: chunk.tokens,
          embedding: vectorLiteral(vectors[index])
        }))
      })
    }
    await db.asService('octotek_kb_worker_finish', {
      p_version: versionId,
      p_chunk_count: chunks.length,
      p_pages: parsed.pages,
      p_model: embedder.model
    })
    return { status: 'ready', chunks: chunks.length, pages: parsed.pages }
  } catch (error) {
    if (error instanceof ParseError) {
      return fail(error.code)
    }
    if (error instanceof EmbedError && error.code === 'embedding_failed') {
      return fail('embedding_failed')
    }
    if (error instanceof KbError && error.code === 'version_not_found') {
      // Deleted while it was being read.
      return { status: 'skipped', reason: 'gone' }
    }
    if (error instanceof EmbedError || error instanceof UpstreamError || error instanceof KbError) {
      await db.asService('octotek_kb_worker_release', { p_version: versionId }).catch(() => {})
      throw error
    }
    // Anything else is a bug in a reader: do not loop on it.
    return fail('unreadable_file')
  }
}

type Sweep = { waiting: string[]; blobDeletes: string[] }

/** The scheduled run: picks up anything left waiting and removes stored files of deleted items. */
export async function sweep(
  deps: IngestDeps,
  enqueue: (versionId: string) => Promise<void>
): Promise<{ requeued: number; removed: number }> {
  const found = await deps.db.asService<Sweep>('octotek_kb_worker_sweep', { p_limit: 100 })
  if (found.blobDeletes.length > 0) {
    await deps.blobs.delete(found.blobDeletes)
    await deps.db.asService('octotek_kb_worker_blobs_deleted', { p_keys: found.blobDeletes })
  }
  for (const versionId of found.waiting) {
    await enqueue(versionId)
  }
  return { requeued: found.waiting.length, removed: found.blobDeletes.length }
}
