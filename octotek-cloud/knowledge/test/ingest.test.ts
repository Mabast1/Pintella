import { describe, expect, it } from 'vitest'
import { hashEmbedder, voyageEmbedder, type Embedder } from '../src/embed'
import { KbError, UpstreamError } from '../src/errors'
import { processNext, sweep } from '../src/ingest'
import { memoryBlobs, type Blobs } from '../src/storage'

const VERSION = 'v-1'

type Options = {
  extension?: string
  bytes?: Uint8Array | null
  embedder?: Embedder
  blobs?: Partial<Blobs>
  refuse?: Record<string, Error>
  released?: object
}

/** The database as the service sees it, recording what it is told about the file. */
async function run(options: Options = {}) {
  const calls: Record<string, any> = {}
  const blobs = memoryBlobs()
  if (options.bytes !== null) {
    await blobs.put('key', options.bytes ?? new TextEncoder().encode('Leave is 25 days.'), '')
  }
  const result = await processNext({
    db: {
      asPerson: async () => null as never,
      async asService(name: string, args = {}) {
        calls[name.replace('octotek_kb_worker_', '')] = args
        const error = options.refuse?.[name]
        if (error) {
          throw error
        }
        if (name === 'octotek_kb_worker_next') {
          return {
            claimed: true,
            versionId: VERSION,
            storageKey: 'key',
            extension: options.extension ?? 'txt',
            name: 'leave.txt'
          } as never
        }
        return (
          name === 'octotek_kb_worker_release'
            ? (options.released ?? { released: true, retryInSeconds: 120 })
            : {}
        ) as never
      }
    },
    blobs: { ...blobs, ...options.blobs },
    embedder: options.embedder ?? hashEmbedder()
  })
  return { result, calls }
}

const voyageAnswering = (status: number) =>
  voyageEmbedder('al-test', async () => new Response('{}', { status }))

describe('a file that cannot be finished', () => {
  it.each<[string, Options]>([
    ['the embedding service is busy', { embedder: voyageAnswering(429) }],
    ['the embedding service is down', { embedder: voyageAnswering(503) }],
    ['our key for it is refused', { embedder: voyageAnswering(401) }],
    [
      'the network fails on the way to it',
      {
        embedder: voyageEmbedder('al-test', async () => {
          throw new TypeError('fetch failed')
        })
      }
    ],
    [
      'the file store does not answer',
      {
        blobs: {
          get: async () => {
            throw new Error('internal error')
          }
        }
      }
    ],
    [
      'the database times out',
      { refuse: { octotek_kb_worker_chunks_put: new UpstreamError(500, '57014') } }
    ]
  ])('waits, without using up a try, when %s', async (_name, options) => {
    const { result, calls } = await run(options)
    expect(result).toMatchObject({ status: 'waiting', retryInSeconds: 120 })
    expect(calls.release).toEqual({ p_version: VERSION, p_outage: true })
    expect(calls.fail).toBeUndefined()
  })

  it.each<[string, Error]>([
    ['refuses the passages', new UpstreamError(400, '22P05')],
    ['finds passages missing', new KbError('invalid_request')]
  ])('uses up a try when the database %s', async (_name, error) => {
    const { calls } = await run({ refuse: { octotek_kb_worker_chunks_put: error } })
    expect(calls.release).toEqual({ p_version: VERSION, p_outage: false })
  })

  it.each<[string, Options, string]>([
    ['it is damaged', { extension: 'pdf' }, 'unreadable_file'],
    ['it is empty', { bytes: new TextEncoder().encode('  \n ') }, 'no_text'],
    ['its bytes are gone', { bytes: null }, 'file_missing'],
    ['the model refuses the text', { embedder: voyageAnswering(400) }, 'embedding_failed']
  ])('fails for good when %s', async (_name, options, code) => {
    const { result, calls } = await run(options)
    expect(result).toEqual({ status: 'failed', versionId: VERSION, code })
    expect(calls.release).toBeUndefined()
  })
})

it('says a file failed when the database gave up on it after a week of outages', async () => {
  const { result } = await run({
    embedder: voyageAnswering(503),
    released: { released: false, failed: 'too_many_attempts' }
  })
  expect(result).toEqual({ status: 'failed', versionId: VERSION, code: 'too_many_attempts' })
})

describe('the scheduled run', () => {
  it('still cleans up when the queue and the file store are down, then reports it', async () => {
    const called: string[] = []
    const blobs: Blobs = {
      ...memoryBlobs(),
      delete: async () => {
        throw new Error('store down')
      }
    }
    const run = sweep(
      {
        db: {
          asPerson: async () => null as never,
          async asService(name: string) {
            called.push(name)
            return (
              name === 'octotek_kb_worker_sweep'
                ? { waiting: ['a'], blobDeletes: ['k'], expired: [{ orgId: 'o', itemId: 'i' }] }
                : { deleted: true }
            ) as never
          }
        },
        blobs,
        embedder: hashEmbedder()
      },
      async () => {
        throw new Error('queue down')
      }
    )
    await expect(run).rejects.toThrow(/queue down.*store down/)
    expect(called).toEqual(['octotek_kb_worker_sweep', 'octotek_kb_worker_trash_delete'])
  })

  it('goes on with the rest when one Trash item cannot be deleted', async () => {
    const tried: string[] = []
    const limits: unknown[] = []
    const result = await sweep(
      {
        db: {
          asPerson: async () => null as never,
          async asService(name: string, args: any = {}, timeoutMs?: number) {
            if (name === 'octotek_kb_worker_sweep') {
              return {
                waiting: ['a', 'b'],
                blobDeletes: [],
                expired: [
                  { orgId: 'o', itemId: 'huge' },
                  { orgId: 'o', itemId: 'small' }
                ]
              } as never
            }
            tried.push(args.p_item)
            limits.push(timeoutMs)
            if (args.p_item === 'huge') {
              throw new UpstreamError(500, '57014')
            }
            return { deleted: true } as never
          }
        },
        blobs: memoryBlobs(),
        embedder: hashEmbedder()
      },
      async () => {}
    )
    expect(tried).toEqual(['huge', 'small'])
    // Longer than the 120 seconds the function in 0009 may take.
    expect(limits).toEqual([125_000, 125_000])
    expect(result).toEqual({ requeued: 2, expired: 1, removed: 0 })
  })
})
