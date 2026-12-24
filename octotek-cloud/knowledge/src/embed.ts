/** Turns text into vectors. Every model here gives 1024 numbers, the width the database stores. */
export interface Embedder {
  /** Stored with every passage; a search only compares vectors made by the same model. */
  readonly model: string
  /** Passages scoring below this against the question are not "found by meaning". */
  readonly minSimilarity: number
  /** The passages of one document, in order. */
  embedDocument(texts: string[]): Promise<number[][]>
  embedQuery(text: string): Promise<number[]>
  /** Re-sorts found passages by how well each answers the question: best first, as indexes. */
  rerank?(query: string, documents: string[]): Promise<number[]>
}

export const DIMENSIONS = 1024

export class EmbedError extends Error {
  constructor(
    readonly code: 'embedding_failed' | 'embedding_busy',
    detail?: string
  ) {
    super(detail ? `${code}: ${detail}` : code)
  }
}

function checked(vectors: unknown, expected: number): number[][] {
  if (
    !Array.isArray(vectors) ||
    vectors.length !== expected ||
    vectors.some((vector) => !Array.isArray(vector) || vector.length !== DIMENSIONS)
  ) {
    throw new EmbedError('embedding_failed', 'unexpected shape')
  }
  return vectors as number[][]
}

type WorkersAi = { run(model: string, input: unknown): Promise<unknown> }

/** Cloudflare Workers AI, bge-m3: runs inside Cloudflare, so no text leaves the account. */
export function workersAiEmbedder(ai: WorkersAi): Embedder {
  const model = '@cf/baai/bge-m3'
  const BATCH = 32
  const run = async (texts: string[]): Promise<number[][]> => {
    let result: unknown
    try {
      // bge-m3 reads about 8,000 tokens; passages are far shorter, the cut is a safety net.
      result = await ai.run(model, { text: texts.map((text) => text.slice(0, 8000)) })
    } catch (error) {
      throw new EmbedError('embedding_busy', String((error as Error).message ?? error))
    }
    return checked((result as { data?: unknown })?.data, texts.length)
  }
  return {
    model: 'bge-m3',
    minSimilarity: 0.4,
    async embedDocument(texts) {
      const vectors: number[][] = []
      for (let start = 0; start < texts.length; start += BATCH) {
        vectors.push(...(await run(texts.slice(start, start + BATCH))))
      }
      return vectors
    },
    embedQuery: async (text) => (await run([text]))[0]
  }
}

type VoyageResponse = { data?: Array<{ data?: Array<{ embedding?: number[]; index?: number }> }> }

/**
 * Voyage AI, voyage-context-4: each passage is embedded together with the rest of its document.
 * Used only when a key is set; the account must have training on its data switched off.
 */
/** Keys made in MongoDB Atlas (they start with `al-`) are served by Atlas; older Voyage keys by Voyage. */
export const voyageBaseUrl = (apiKey: string): string =>
  apiKey.startsWith('al-') ? 'https://ai.mongodb.com/v1' : 'https://api.voyageai.com/v1'

const RERANK_MODEL = 'rerank-3'

export function voyageEmbedder(
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
  baseUrl: string = voyageBaseUrl(apiKey)
): Embedder {
  const model = 'voyage-context-4'
  // One request holds one window of a document: under the model's 32,000 tokens of context.
  const WINDOW_TOKENS = 24_000
  const call = async (inputs: string[][], inputType: 'document' | 'query'): Promise<number[][]> => {
    const response = await fetchImpl(`${baseUrl.replace(/\/+$/, '')}/contextualizedembeddings`, {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ inputs, model, input_type: inputType, output_dimension: DIMENSIONS }),
      signal: AbortSignal.timeout(60_000)
    })
    if (!response.ok) {
      // Only these are about the document. A refused key or an empty balance is ours to fix.
      const busy = ![400, 413, 422].includes(response.status)
      throw new EmbedError(
        busy ? 'embedding_busy' : 'embedding_failed',
        `voyage ${response.status}`
      )
    }
    const body = (await response.json()) as VoyageResponse
    const chunks = [...(body.data?.[0]?.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    return checked(
      chunks.map((chunk) => chunk.embedding),
      inputs[0].length
    )
  }
  return {
    model,
    // Right passages scored as low as 0.27 on real documents.
    minSimilarity: 0.25,
    async embedDocument(texts) {
      const vectors: number[][] = []
      let window: string[] = []
      let tokens = 0
      const send = async () => {
        if (window.length > 0) {
          vectors.push(...(await call([window], 'document')))
          window = []
          tokens = 0
        }
      }
      for (const text of texts) {
        // Rough on purpose (3 characters a token) so a window never runs over.
        const cost = Math.ceil(text.length / 3)
        if (tokens + cost > WINDOW_TOKENS) {
          await send()
        }
        window.push(text)
        tokens += cost
      }
      await send()
      return vectors
    },
    embedQuery: async (text) => (await call([[text]], 'query'))[0],
    async rerank(query, documents) {
      const response = await fetchImpl(`${baseUrl}/rerank`, {
        method: 'POST',
        headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({ model: RERANK_MODEL, query, documents }),
        signal: AbortSignal.timeout(8_000)
      })
      if (!response.ok) {
        throw new EmbedError('embedding_busy', `voyage rerank ${response.status}`)
      }
      const body = (await response.json()) as { data?: { index?: number }[] }
      const order = (body.data ?? []).map((entry) => entry.index)
      const valid = order.every(
        (index) => Number.isInteger(index) && index! >= 0 && index! < documents.length
      )
      if (!valid || new Set(order).size !== documents.length) {
        throw new EmbedError('embedding_failed', 'voyage rerank returned an incomplete order')
      }
      return order as number[]
    }
  }
}

function hash(word: string): number {
  let value = 2166136261
  for (let i = 0; i < word.length; i += 1) {
    value ^= word.charCodeAt(i)
    value = Math.imul(value, 16777619)
  }
  return value >>> 0
}

const STOP = new Set(
  'a an and are as at be by for from has have how i in is it of on or that the this to was what when where which who will with you your do does can'.split(
    ' '
  )
)

/**
 * No model at all: words hashed into the vector, so texts sharing words land close together.
 * For the local stack and tests only; it knows nothing about meaning.
 */
export function hashEmbedder(): Embedder {
  const embed = (text: string): number[] => {
    const vector = new Array<number>(DIMENSIONS).fill(0)
    for (const raw of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
      const word = raw.length > 4 ? raw.replace(/(ing|ed|es|s)$/, '') : raw
      if (!STOP.has(word)) {
        vector[hash(word) % DIMENSIONS] += 1
      }
    }
    const length = Math.hypot(...vector)
    return length === 0
      ? vector.map((_, index) => (index === 0 ? 1 : 0))
      : vector.map((v) => v / length)
  }
  return {
    model: 'local-hash',
    minSimilarity: 0.12,
    embedDocument: async (texts) => texts.map(embed),
    embedQuery: async (text) => embed(text)
  }
}

/** The text form the database reads a vector from. Five digits is more than halfvec keeps. */
export const vectorLiteral = (vector: number[]): string =>
  `[${vector.map((value) => (Number.isFinite(value) ? Number(value.toPrecision(5)) : 0)).join(',')}]`
