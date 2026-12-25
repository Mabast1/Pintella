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
  | { status: 'ready'; versionId: string; chunks: number; pages: number | null }
  | { status: 'failed'; versionId: string; code: string }
  | { status: 'waiting'; versionId: string; retryInSeconds: number | null; reason: string }
  | { status: 'gone'; versionId: string }
  | { status: 'idle' }

type Released = { released: boolean; retryInSeconds?: number; failed?: string }

// Small enough that one request to the database stays well under a megabyte.
const BATCH = 40

// A little past the 120 seconds the database allows itself for it.
const TRASH_DELETE_MS = 125_000

/** Not the file's fault: the same file may well be read once the service behind it is back. */
function isOutage(error: unknown): boolean {
  if (error instanceof KbError) {
    return false
  }
  if (error instanceof UpstreamError) {
    // 400 and the like: the database refused what this file produced.
    return ![400, 406, 409, 413, 415, 422].includes(error.status)
  }
  return true
}

/**
 * Reads the file whose turn it is into searchable passages. The database picks it, so that
 * organizations take turns whatever order the queue delivers in; a second run at the same time
 * gets another file. A file that cannot be read is marked failed for good. Anything that may
 * pass goes back in line, and the answer says when to try again.
 */
export async function processNext(deps: IngestDeps): Promise<IngestResult> {
  const { db, blobs, embedder } = deps
  const claim = await db.asService<Claim>('octotek_kb_worker_next')
  if (!claim.claimed) {
    return { status: 'idle' }
  }
  const { versionId } = claim
  const fail = async (code: string): Promise<IngestResult> => {
    await db.asService('octotek_kb_worker_fail', { p_version: versionId, p_code: code })
    return { status: 'failed', versionId, code }
  }
  try {
    const bytes = await blobs.get(claim.storageKey)
    if (!bytes) {
      return await fail('file_missing')
    }
    let parsed: Awaited<ReturnType<typeof parseFile>>
    let chunks: ReturnType<typeof chunkBlocks>
    try {
      parsed = await parseFile(claim.extension, bytes)
      chunks = chunkBlocks(parsed.blocks)
    } catch (error) {
      // Anything but a ParseError is a bug in a reader: do not loop on it.
      return await fail(error instanceof ParseError ? error.code : 'unreadable_file')
    }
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
    return { status: 'ready', versionId, chunks: chunks.length, pages: parsed.pages }
  } catch (error) {
    if (error instanceof EmbedError && error.code === 'embedding_failed') {
      return fail('embedding_failed')
    }
    if (error instanceof KbError && error.code === 'version_not_found') {
      // Deleted while it was being read.
      return { status: 'gone', versionId }
    }
    const released = await db.asService<Released>('octotek_kb_worker_release', {
      p_version: versionId,
      p_outage: isOutage(error)
    })
    if (released.failed) {
      return { status: 'failed', versionId, code: released.failed }
    }
    return {
      status: 'waiting',
      versionId,
      retryInSeconds: released.retryInSeconds ?? null,
      reason: String(error)
    }
  }
}

type Sweep = {
  waiting: string[]
  blobDeletes: string[]
  expired: { orgId: string; itemId: string }[]
}

/**
 * The scheduled run: has anything left waiting read, empties old Trash, and removes the stored
 * files of deleted items.
 */
export async function sweep(
  deps: IngestDeps,
  requestReads: (count: number) => Promise<void>
): Promise<{ requeued: number; expired: number; removed: number }> {
  const found = await deps.db.asService<Sweep>('octotek_kb_worker_sweep', { p_limit: 200 })
  // Three separate jobs: trouble with one never keeps the others from running.
  const failures: unknown[] = []
  const attempt = async (job: () => Promise<void>): Promise<void> => {
    try {
      await job()
    } catch (error) {
      failures.push(error)
    }
  }
  if (found.waiting.length > 0) {
    await attempt(() => requestReads(found.waiting.length))
  }
  if (found.blobDeletes.length > 0) {
    await attempt(async () => {
      await deps.blobs.delete(found.blobDeletes)
      await deps.db.asService('octotek_kb_worker_blobs_deleted', { p_keys: found.blobDeletes })
    })
  }
  let expired = 0
  for (const { orgId, itemId } of found.expired) {
    try {
      const answer = await deps.db.asService<{ deleted: boolean }>(
        'octotek_kb_worker_trash_delete',
        { p_org: orgId, p_item: itemId },
        TRASH_DELETE_MS
      )
      expired += answer.deleted ? 1 : 0
    } catch (error) {
      // The next run lists it again.
      console.error('trash', itemId, String(error))
    }
  }
  if (failures.length > 0) {
    // The run is reported as failed; the next one finds whatever is left.
    throw new AggregateError(failures, `sweep: ${failures.map(String).join('; ')}`)
  }
  return { requeued: found.waiting.length, expired, removed: found.blobDeletes.length }
}
