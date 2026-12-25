import { EmbedError, vectorLiteral, type Embedder } from './embed'
import { KbError } from './errors'
import { json, need, text, via, type Body, type Call } from './request'

/** How many found passages the second pass chooses from. */
const RERANK_POOL = 30
type Found = { title?: string; heading?: string | null; content?: string }
const rerankText = (found: Found): string =>
  [found.title, found.heading, found.content].filter(Boolean).join('\n')

type Hits<T> = { results: T[]; keywordsOnly: boolean; reranked: boolean }

/** A search text within what the database accepts, or a refusal. */
export function queryText(value: unknown): string {
  const query = need(text(value)).trim()
  if (!query || query.length > 1000) {
    throw new KbError('invalid_request')
  }
  return query
}

/** Meaning and keyword search over what `run` may see, then the second ranking pass. */
export async function find<T extends Found>(
  embedder: Embedder,
  query: string,
  limit: number,
  run: (args: Body) => Promise<{ results: T[] }>
): Promise<Hits<T>> {
  let embedding: string | null = null
  try {
    embedding = vectorLiteral(await embedder.embedQuery(query))
  } catch (error) {
    if (!(error instanceof EmbedError)) {
      throw error
    }
    // The embedding service is down: answer by keywords alone, and say so.
  }
  const rerank = embedder.rerank?.bind(embedder)
  const found = await run({
    p_query: query,
    p_embedding: embedding,
    p_model: embedding ? embedder.model : null,
    // A wider net when a second pass will pick the best of it.
    p_limit: rerank ? RERANK_POOL : limit,
    p_min_similarity: embedder.minSimilarity
  })
  let results = found.results
  let reranked = false
  if (rerank && results.length > 1) {
    try {
      const order = await rerank(query, results.map(rerankText))
      results = order.map((index) => results[index])
      reranked = true
    } catch (error) {
      if (!(error instanceof EmbedError)) {
        throw error
      }
      // The second pass is down: the first ranking stands.
    }
  }
  return { results: results.slice(0, limit), keywordsOnly: embedding === null, reranked }
}

export async function search(embedder: Embedder, call: Call, body: Body): Promise<Response> {
  const query = queryText(body.query)
  const limit = Number.isInteger(body.limit) ? Math.min(Math.max(body.limit as number, 1), 20) : 8
  const run = (args: Body) =>
    call<{ results: Found[] }>('search', { ...args, p_via: via(body.via) })
  return json(200, await find(embedder, query, limit, run))
}
