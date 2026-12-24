import { describe, expect, it } from 'vitest'
import { createApi } from '../src/api'
import { hashEmbedder } from '../src/embed'
import { KB_ERROR_STATUS, KbError, type KbErrorCode } from '../src/errors'
import { MAX_IMPORT_ENTRIES, MAX_IMPORT_JSON_BYTES, MAX_IMPORT_PATH } from '../src/imports'
import { memoryBlobs } from '../src/storage'
import { createDatabase } from '../src/supabase'

const ORG = '11111111-1111-4111-8111-111111111111'
const FOLDER = '22222222-2222-4222-8222-222222222222'
const IMPORT = '33333333-3333-4333-8333-333333333333'
const GROUP = '44444444-4444-4444-8444-444444444444'
const BASE = `https://kb.example.test/v1/knowledge/orgs/${ORG}`

type Seen = { token: string; name: string; args: Record<string, any> }

function setup(answer: (name: string) => unknown = () => ({ ok: true })) {
  const seen: Seen[] = []
  const api = createApi({
    db: {
      async asPerson(token, name, args = {}) {
        seen.push({ token, name, args })
        const reply = answer(name)
        if (reply instanceof Error) {
          throw reply
        }
        return reply as never
      },
      asService: async () => null as never
    },
    blobs: memoryBlobs(),
    embedder: hashEmbedder(),
    enqueue: async () => {}
  })
  const call = async (method: string, path: string, body?: unknown, token: string | null = 't') => {
    const response = await api.handle(
      new Request(`${BASE}${path}`, {
        method,
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          'cf-connecting-ip': '203.0.113.9'
        },
        body:
          body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body)
      })
    )
    return { status: response!.status, body: (await response!.json()) as any }
  }
  return { seen, call }
}

const source = (extra: Record<string, unknown> = {}) => ({
  targetId: FOLDER,
  sourceKind: 'folder',
  sourceName: 'Handbook',
  entries: [{ path: 'a/b.txt', bytes: 12 }],
  ...extra
})

describe('import routes', () => {
  it('passes a plan and a begin to the database as the caller, with only path and bytes', async () => {
    const { seen, call } = setup()
    const body = source({ entries: [{ path: 'a/b.txt', bytes: 12, sha256: 'x', extra: true }] })
    expect((await call('POST', '/imports/plan', body)).status).toBe(200)
    expect((await call('POST', '/imports', body)).status).toBe(201)
    expect(seen.map((s) => s.name)).toEqual(['octotek_kb_import_plan', 'octotek_kb_import_begin'])
    const expected = {
      p_org: ORG,
      p_target: FOLDER,
      p_source_kind: 'folder',
      p_source_name: 'Handbook',
      p_entries: [{ path: 'a/b.txt', bytes: 12 }]
    }
    expect(seen[0]).toEqual({ token: 't', name: 'octotek_kb_import_plan', args: expected })
    expect(seen[1].args).toMatchObject({ ...expected, p_context: { ip: '203.0.113.9' } })
  })

  it('passes locally skipped files of a start with only a clipped path and a known reason', async () => {
    const { seen, call } = setup()
    const long = 'x'.repeat(MAX_IMPORT_PATH + 50)
    const localSkips = [
      { path: '../up.txt', reason: 'unsafe_path', extra: 1 },
      { path: long, reason: 'link' }
    ]
    expect((await call('POST', '/imports', source({ localSkips }))).status).toBe(201)
    expect((await call('POST', '/imports', source())).status).toBe(201)
    expect(seen.map((s) => s.args.p_local_skips)).toEqual([
      [
        { path: '../up.txt', reason: 'unsafe_path' },
        { path: long.slice(0, MAX_IMPORT_PATH), reason: 'link' }
      ],
      null
    ])
    for (const bad of [
      'a',
      [{ path: 'a', reason: 'made_up' }],
      [{ path: '', reason: 'link' }],
      [1]
    ]) {
      const got = await call('POST', '/imports', source({ localSkips: bad }))
      expect([got.status, got.body]).toEqual([400, { error: 'invalid_request' }])
    }
    const many = Array.from({ length: MAX_IMPORT_ENTRIES + 1 }, () => ({
      path: 'a',
      reason: 'link'
    }))
    expect((await call('POST', '/imports', source({ localSkips: many }))).body).toEqual({
      error: 'too_many_entries'
    })
  })

  it('lists, gets and finishes imports', async () => {
    const { seen, call } = setup()
    expect((await call('GET', '/imports')).status).toBe(200)
    expect((await call('GET', `/imports/${IMPORT}`)).status).toBe(200)
    expect((await call('POST', `/imports/${IMPORT}/finish`)).status).toBe(200)
    expect((await call('POST', `/imports/${IMPORT}/finish`, { canceled: true })).status).toBe(200)
    expect(seen.map((s) => [s.name, s.args.p_import, s.args.p_canceled])).toEqual([
      ['octotek_kb_import_list', undefined, undefined],
      ['octotek_kb_import_get', IMPORT, undefined],
      ['octotek_kb_import_finish', IMPORT, false],
      ['octotek_kb_import_finish', IMPORT, true]
    ])
  })

  it('refuses malformed requests before the database is asked', async () => {
    const { seen, call } = setup()
    const bad: unknown[] = [
      source({ targetId: 'nope' }),
      source({ targetId: undefined }),
      source({ sourceKind: 'drive' }),
      source({ sourceName: 7 }),
      source({ sourceName: 'n'.repeat(801) }),
      source({ entries: [] }),
      source({ entries: 'a.txt' }),
      source({ entries: [null] }),
      source({ entries: ['a.txt'] }),
      source({ entries: [{ path: '', bytes: 1 }] }),
      source({ entries: [{ path: 'a.txt' }] }),
      source({ entries: [{ path: 'a.txt', bytes: '12' }] }),
      source({ entries: [{ path: 'a.txt', bytes: 1.5 }] }),
      source({ entries: [{ path: 'a.txt', bytes: -1 }] }),
      source({ entries: [{ path: 'a.txt', bytes: 2 ** 60 }] }),
      '[1,2]',
      '{not json'
    ]
    for (const body of bad) {
      for (const path of ['/imports/plan', '/imports']) {
        const got = await call('POST', path, body)
        expect([got.status, got.body], JSON.stringify(body)).toEqual([
          400,
          { error: 'invalid_request' }
        ])
      }
    }
    for (const [method, path, body] of [
      ['GET', '/imports/not-an-id', undefined],
      ['POST', '/imports/not-an-id/finish', {}],
      ['POST', `/imports/${IMPORT}/finish`, { canceled: 'yes' }]
    ] as const) {
      expect((await call(method, path, body)).body).toEqual({ error: 'invalid_request' })
    }
    expect((await call('GET', '/imports/plan')).status).toBe(404)
    expect((await call('DELETE', `/imports/${IMPORT}`)).status).toBe(404)
    expect((await call('GET', `/imports/${IMPORT}/finish`)).status).toBe(404)
    expect((await call('GET', '/imports', undefined, null)).body).toEqual({
      error: 'not_signed_in'
    })
    expect(seen).toEqual([])
  })

  it('takes 2,000 entries, refuses one more, and refuses a body past the size limit', async () => {
    const { seen, call } = setup()
    const many = (count: number) =>
      source({
        entries: Array.from({ length: count }, (_, n) => ({ path: `f${n}.txt`, bytes: 1 }))
      })
    expect((await call('POST', '/imports/plan', many(MAX_IMPORT_ENTRIES))).status).toBe(200)
    expect(seen[0].args.p_entries).toHaveLength(MAX_IMPORT_ENTRIES)
    const over = await call('POST', '/imports', many(MAX_IMPORT_ENTRIES + 1))
    expect([over.status, over.body]).toEqual([400, { error: 'too_many_entries' }])
    const huge = source({
      sourceName: 'x',
      entries: [{ path: 'p'.repeat(MAX_IMPORT_JSON_BYTES), bytes: 1 }]
    })
    const refused = await call('POST', '/imports/plan', huge)
    expect([refused.status, refused.body]).toEqual([400, { error: 'invalid_request' }])
    // Other routes keep the small limit.
    const finish = await call('POST', `/imports/${IMPORT}/finish`, { pad: 'x'.repeat(17 * 1024) })
    expect(finish.status).toBe(400)
    expect(seen).toHaveLength(1)
  })

  it('clips an over-long path so the database reports that one file instead of the call failing', async () => {
    const { seen, call } = setup()
    const long = `${'d'.repeat(MAX_IMPORT_PATH)}/file.txt`
    const exact = 'e'.repeat(MAX_IMPORT_PATH)
    await call(
      'POST',
      '/imports/plan',
      source({
        entries: [
          { path: long, bytes: 1 },
          { path: exact, bytes: 1 }
        ]
      })
    )
    expect(seen[0].args.p_entries.map((entry: any) => entry.path.length)).toEqual([
      MAX_IMPORT_PATH + 1,
      MAX_IMPORT_PATH
    ])
  })
})

describe('uploads inside an import', () => {
  const file = { parentId: FOLDER, name: 'a.txt', bytes: 3, sha256: 'A'.repeat(64) }
  const begun = () => ({ item: {}, version: { id: IMPORT } })

  it('passes the import id, or null without one', async () => {
    const { seen, call } = setup(begun)
    expect((await call('POST', '/uploads', { ...file, importId: IMPORT })).status).toBe(201)
    expect((await call('POST', '/uploads', file)).status).toBe(201)
    expect(seen.map((s) => s.args.p_import)).toEqual([IMPORT, null])
    expect(seen[0].args.p_sha256).toBe('a'.repeat(64))
  })

  it('refuses an import id that is not an id', async () => {
    const { seen, call } = setup(begun)
    const got = await call('POST', '/uploads', { ...file, importId: 'latest' })
    expect([got.status, got.body]).toEqual([400, { error: 'invalid_request' }])
    expect(seen).toEqual([])
  })
})

describe('sharing with a group', () => {
  it('names a person, a group or everyone', async () => {
    const { seen, call } = setup()
    const path = `/items/${FOLDER}/access`
    await call('POST', path, { principalType: 'group', principalId: GROUP, level: 'viewer' })
    await call('POST', path, { principalId: GROUP, level: 'editor' })
    await call('POST', path, { principalType: 'everyone', principalId: GROUP, level: 'viewer' })
    await call('POST', `${path}/remove`, { principalType: 'group', principalId: GROUP })
    expect(
      seen.map((s) => [s.name, s.args.p_principal_type, s.args.p_principal_id, s.args.p_level])
    ).toEqual([
      ['octotek_kb_access_share', 'group', GROUP, 'viewer'],
      ['octotek_kb_access_share', 'user', GROUP, 'editor'],
      ['octotek_kb_access_share', 'everyone', null, 'viewer'],
      ['octotek_kb_access_unshare', 'group', GROUP, undefined]
    ])
  })

  it('refuses an unknown kind of principal and a group without an id', async () => {
    const { seen, call } = setup()
    const path = `/items/${FOLDER}/access`
    for (const body of [
      { principalType: 'team', principalId: GROUP, level: 'viewer' },
      { principalType: 'group', level: 'viewer' },
      { principalType: 'group', principalId: 'everyone', level: 'viewer' },
      { principalType: 7, principalId: GROUP, level: 'viewer' }
    ]) {
      expect((await call('POST', path, body)).body).toEqual({ error: 'invalid_request' })
      expect((await call('POST', `${path}/remove`, body)).body).toEqual({
        error: 'invalid_request'
      })
    }
    expect(seen).toEqual([])
  })
})

describe('refusals', () => {
  const expected: Partial<Record<KbErrorCode, number>> = {
    group_not_found: 404,
    import_not_found: 404,
    member_not_found: 404,
    too_many_entries: 400,
    limit_reached: 409,
    name_taken: 409,
    personal_org: 409,
    rate_limited: 429,
    forbidden: 403
  }

  it('travel with the status the app expects', async () => {
    for (const [code, status] of Object.entries(expected)) {
      expect(KB_ERROR_STATUS[code as KbErrorCode]).toBe(status)
      const { call } = setup(() => new KbError(code as KbErrorCode))
      const got = await call('POST', '/imports', source())
      expect([got.status, got.body]).toEqual([status, { error: code }])
    }
  })

  it('are read from what the database raised', async () => {
    const raised = (message: string) =>
      createDatabase(
        { url: 'https://db.example.test', publishableKey: 'k', secretKey: 's' },
        (async () =>
          new Response(JSON.stringify({ code: 'P0001', message }), { status: 400 })) as typeof fetch
      )
    for (const code of ['group_not_found', 'import_not_found', 'too_many_entries']) {
      await expect(raised(code).asPerson('t', 'octotek_kb_import_get')).rejects.toMatchObject({
        code
      })
    }
    await expect(raised('something_else').asPerson('t', 'x')).rejects.toThrow('upstream_400')
  })
})
