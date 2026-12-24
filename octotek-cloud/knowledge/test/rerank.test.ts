import { describe, expect, it } from 'vitest'
import { voyageEmbedder } from '../src/embed'

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('second ranking pass', () => {
  it('asks the Atlas address for Atlas keys and returns the new order', async () => {
    const calls: { url: string; body: any }[] = []
    const voyage = voyageEmbedder('al-test', async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) })
      return reply({ data: [{ index: 2 }, { index: 0 }, { index: 1 }] })
    })
    expect(await voyage.rerank!('hotel cap', ['a', 'b', 'c'])).toEqual([2, 0, 1])
    expect(calls[0].url).toBe('https://ai.mongodb.com/v1/rerank')
    expect(calls[0].body).toMatchObject({ query: 'hotel cap', documents: ['a', 'b', 'c'] })
  })

  it('refuses an order that drops or repeats a passage, so nothing found is lost', async () => {
    const voyage = voyageEmbedder('al-test', async () =>
      reply({ data: [{ index: 0 }, { index: 0 }] })
    )
    await expect(voyage.rerank!('q', ['a', 'b'])).rejects.toThrow('incomplete order')
    const down = voyageEmbedder('al-test', async () => reply({}, 503))
    await expect(down.rerank!('q', ['a', 'b'])).rejects.toThrow('embedding_busy')
  })
})
