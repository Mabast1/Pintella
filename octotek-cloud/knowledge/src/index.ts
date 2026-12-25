import { WorkerEntrypoint } from 'cloudflare:workers'
import { createApi } from './api'
import { hashEmbedder, voyageEmbedder, workersAiEmbedder, type Embedder } from './embed'
import { processNext, sweep, type IngestDeps } from './ingest'
import { createOutsideApi, type OutsideApi } from './outside'
import { memoryBlobs, r2Blobs, type Blobs } from './storage'
import { createDatabase } from './supabase'

export type Env = {
  SUPABASE_URL: string
  SUPABASE_PUBLISHABLE_KEY?: string
  SUPABASE_ANON_KEY?: string
  SUPABASE_SECRET_KEY?: string
  SUPABASE_SERVICE_ROLE_KEY?: string
  /** `voyage` (default once VOYAGE_API_KEY is set), `workers-ai` or `local-hash` (tests only). */
  KNOWLEDGE_EMBEDDER?: string
  /** `off` skips the second ranking pass; anything else leaves it on. */
  KNOWLEDGE_RERANK?: string
  VOYAGE_API_KEY?: string
  /** Overrides where Voyage is called; by default the key's own kind decides. */
  VOYAGE_API_URL?: string
  FILES?: R2Bucket
  AI?: { run(model: string, input: unknown): Promise<unknown> }
  INGEST?: Queue<IngestMessage>
}

/**
 * A message only says that something is waiting; the database decides which file is next. So a
 * lost or repeated message does no harm. `versionId` is there for the logs.
 */
type IngestMessage = { versionId?: string }
type Deps = IngestDeps & { blobs: Blobs; embedder: Embedder }

// Without a bucket binding (local runs) files live in memory for the life of the process.
const localBlobs = memoryBlobs()

function chooseEmbedder(env: Env): Embedder {
  const fallback = env.VOYAGE_API_KEY ? 'voyage' : 'workers-ai'
  const choice = (env.KNOWLEDGE_EMBEDDER || fallback).trim().toLowerCase()
  if (choice === 'voyage' && env.VOYAGE_API_KEY) {
    const voyage = voyageEmbedder(env.VOYAGE_API_KEY, fetch, env.VOYAGE_API_URL || undefined)
    const rerankOff = (env.KNOWLEDGE_RERANK ?? '').trim().toLowerCase() === 'off'
    return rerankOff ? { ...voyage, rerank: undefined } : voyage
  }
  if (choice === 'local-hash') {
    return hashEmbedder()
  }
  if (!env.AI) {
    throw new Error('missing_binding_AI')
  }
  return workersAiEmbedder(env.AI)
}

function required(env: Env, ...names: Array<keyof Env>): string {
  for (const name of names) {
    const value = env[name]
    if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }
  }
  throw new Error(`missing_env_${String(names[0])}`)
}

function depsFor(env: Env): Deps {
  return {
    db: createDatabase({
      url: required(env, 'SUPABASE_URL').replace(/\/+$/, ''),
      publishableKey: required(env, 'SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_ANON_KEY'),
      secretKey: required(env, 'SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY')
    }),
    blobs: env.FILES ? r2Blobs(env.FILES) : localBlobs,
    embedder: chooseEmbedder(env)
  }
}

/**
 * For the public MCP service only, which binds to this entrypoint by name. It is not reachable
 * over HTTP, and the login service's binding does not include it.
 */
export class Outside extends WorkerEntrypoint<Env> implements OutsideApi {
  private get api(): OutsideApi {
    return createOutsideApi(depsFor(this.env))
  }
  org(slug: string) {
    return this.api.org(slug)
  }
  start(orgId: string, app: string, clientName: string, returnHost: string) {
    return this.api.start(orgId, app, clientName, returnHost)
  }
  finish(signIn: string, codeHash: string) {
    return this.api.finish(signIn, codeHash)
  }
  check(connection: string, orgId: string) {
    return this.api.check(connection, orgId)
  }
  search(connection: string, orgId: string, query: string, limit: number) {
    return this.api.search(connection, orgId, query, limit)
  }
  read(connection: string, orgId: string, item: string, from: number, limit: number) {
    return this.api.read(connection, orgId, item, from, limit)
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    let deps: Deps
    try {
      deps = depsFor(env)
    } catch (error) {
      // A missing setting names itself, so setup mistakes are easy to spot.
      return Response.json({ error: (error as Error).message }, { status: 500 })
    }
    const api = createApi({
      ...deps,
      async enqueue(versionId) {
        if (env.INGEST) {
          await env.INGEST.send({ versionId })
        } else {
          // No queue (local runs): read the file after the response has gone out.
          ctx.waitUntil(processNext(deps).catch((error) => console.error('ingest', error)))
        }
      }
    })
    return (await api.handle(request)) ?? Response.json({ error: 'not_found' }, { status: 404 })
  },

  async queue(batch: MessageBatch<IngestMessage>, env: Env): Promise<void> {
    const deps = depsFor(env)
    for (const message of batch.messages) {
      try {
        const result = await processNext(deps)
        console.log('ingest', JSON.stringify(result))
        if (result.status === 'waiting' && result.retryInSeconds !== null) {
          message.retry({ delaySeconds: result.retryInSeconds })
        } else {
          message.ack()
        }
      } catch (error) {
        // The database is out of reach. If it outlasts the retries, the sweep asks again.
        console.error('ingest retry', String(error))
        message.retry({ delaySeconds: Math.min(60 * 2 ** message.attempts, 900) })
      }
    }
  },

  async scheduled(_event: ScheduledController, env: Env): Promise<void> {
    const deps = depsFor(env)
    const result = await sweep(deps, async (count) => {
      if (!env.INGEST) {
        for (let read = 0; read < count; read += 1) {
          await processNext(deps)
        }
        return
      }
      // At most 100 messages a call.
      for (let left = count; left > 0; left -= 100) {
        await env.INGEST.sendBatch(
          Array.from({ length: Math.min(left, 100) }, () => ({ body: {} }))
        )
      }
    })
    console.log('sweep', JSON.stringify(result))
  }
}
