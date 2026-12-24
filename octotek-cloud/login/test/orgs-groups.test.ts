import { describe, expect, it } from 'vitest'
import { createHandler } from '../src/handler'
import { createSupabaseGroupStore } from '../src/orgs/groups-store'
import { UpstreamError, type AuthProvider, type SupabaseSession } from '../src/types'
import { config, fakeAuth, memoryArtifacts, memoryStore } from './fakes'
import { createGroupFakes } from './groups-fakes'
import { createOrgFakes, type FakeUser } from './orgs-fakes'

const BASE = 'https://login.example.test'
const NOBODY = '00000000-0000-4000-8000-000000000000'

function setup(options: { groups?: boolean } = {}) {
  const fakes = createOrgFakes()
  const groups = createGroupFakes(fakes)
  const session = (user: FakeUser): SupabaseSession => ({
    accessToken: fakes.tokenFor(user.id),
    refreshToken: `refresh-${user.id}`,
    expiresAt: fakes.now() + 3_600_000,
    user: { id: user.id, email: user.email }
  })
  const auth: AuthProvider = {
    ...fakeAuth(),
    getUser: fakes.getUser,
    async sendEmailCode() {},
    async verifyEmailCode(email) {
      const user = [...fakes.state.users.values()].find((u) => u.email === email)
      if (!user) throw new UpstreamError(403, 'otp_expired')
      return session(user)
    }
  }
  const handle = createHandler({
    config: { ...config, orgsEnabled: true },
    auth,
    store: memoryStore(),
    artifacts: memoryArtifacts(),
    orgs: {
      store: fakes.store,
      staff: fakes.staff,
      groups: options.groups === false ? undefined : groups.store
    },
    now: fakes.now
  })
  const add = (email: string, name: string, role?: 'admin' | 'member' | 'guest') => {
    const user = fakes.addUser({ email, name })
    if (role) fakes.seedMember(acme.id, user.id, role)
    return { ...user, token: fakes.tokenFor(user.id) }
  }
  const ownerUser = fakes.addUser({ email: 'olivia@acme.test', name: 'Olivia Owner' })
  const acme = fakes.seedCompany({ name: 'Acme', slug: 'acme', seats: 9, owner: ownerUser })
  const owner = { ...ownerUser, token: fakes.tokenFor(ownerUser.id) }
  const adam = add('adam@acme.test', 'Adam Admin', 'admin')
  const mia = add('mia@acme.test', 'Mia Member', 'member')
  const gus = add('gus@partner.test', 'Gus Guest', 'guest')
  const zoe = add('zoe@elsewhere.test', 'Zoe Stranger')

  const call = async (method: string, path: string, token?: string, body?: unknown) => {
    const response = await handle(
      new Request(`${BASE}${path}`, {
        method,
        headers: {
          'content-type': 'application/json',
          ...(token ? { authorization: `Bearer ${token}` } : {})
        },
        body: body === undefined ? undefined : JSON.stringify(body)
      })
    )
    return { status: response.status, body: (await response.json()) as any }
  }

  function browser() {
    const jar = new Map<string, string>()
    async function send(path: string, form?: [string, string][]): Promise<Response> {
      const headers = new Headers()
      if (jar.size) headers.set('cookie', [...jar].map(([k, v]) => `${k}=${v}`).join('; '))
      if (form) {
        headers.set('content-type', 'application/x-www-form-urlencoded')
        headers.set('origin', BASE)
      }
      const response = await handle(
        new Request(`${BASE}${path}`, {
          method: form ? 'POST' : 'GET',
          headers,
          body: form ? new URLSearchParams(form).toString() : undefined
        })
      )
      for (const line of response.headers.getSetCookie()) {
        const [pair] = line.split(';')
        const [name, ...rest] = pair.split('=')
        const value = rest.join('=')
        if (/Max-Age=0\b/.test(line) || !value) jar.delete(name)
        else jar.set(name, value)
      }
      return response
    }
    async function signIn(email: string) {
      await send('/company/login', [['email', email]])
      await send('/company/verify', [['code', '123456']])
    }
    /** Posts a form and returns where it went and the page shown there. */
    async function post(path: string, form: [string, string][] = []) {
      const answer = await send(path, form)
      const to = answer.headers.get('location') ?? ''
      return { status: answer.status, to, html: to ? await (await send(to)).text() : '' }
    }
    const text = async (path: string) => (await send(path)).text()
    return { send, signIn, post, text }
  }

  return { fakes, groups, call, browser, acme, owner, adam, mia, gus, zoe }
}

describe('groups API', () => {
  it('creates, lists, renames and deletes groups for owners and admins', async () => {
    const t = setup()
    const url = `/v1/orgs/${t.acme.id}/groups`
    const made = await t.call('POST', url, t.adam.token, { name: '  Finance   team ' })
    expect(made.status).toBe(201)
    expect(made.body.group).toMatchObject({
      orgId: t.acme.id,
      name: 'Finance team',
      description: '',
      memberCount: 0,
      mine: false,
      members: []
    })
    const id = made.body.group.id
    const legal = await t.call('POST', url, t.owner.token, {
      name: 'Legal',
      description: 'Counsel'
    })
    expect(legal.body.group.description).toBe('Counsel')

    const listed = await t.call('GET', url, t.owner.token)
    expect(listed.status).toBe(200)
    expect(listed.body.groups.map((g: any) => g.name)).toEqual(['Finance team', 'Legal'])

    const renamed = await t.call('PATCH', `${url}/${id}`, t.owner.token, { name: 'Finance' })
    expect([renamed.status, renamed.body.group.name]).toEqual([200, 'Finance'])
    const described = await t.call('PATCH', `${url}/${id}`, t.owner.token, { description: 'Money' })
    expect(described.body.group).toMatchObject({ name: 'Finance', description: 'Money' })
    const cleared = await t.call('PATCH', `${url}/${id}`, t.owner.token, { description: '' })
    expect(cleared.body.group.description).toBe('')

    t.groups.rows.find((row) => row.id === id)!.grants = 3
    const gone = await t.call('DELETE', `${url}/${id}`, t.adam.token)
    expect([gone.status, gone.body]).toEqual([200, { deleted: true, grantsRemoved: 3 }])
    const again = await t.call('DELETE', `${url}/${id}`, t.adam.token)
    expect([again.status, again.body]).toEqual([404, { error: 'group_not_found' }])
  })

  it('adds and removes members, skipping people already in', async () => {
    const t = setup()
    const url = `/v1/orgs/${t.acme.id}/groups`
    const id = (await t.call('POST', url, t.owner.token, { name: 'Finance' })).body.group.id
    const added = await t.call('POST', `${url}/${id}/members`, t.owner.token, {
      userIds: [t.mia.id, t.gus.id, t.mia.id]
    })
    expect([added.status, added.body.added]).toEqual([200, 2])
    expect(added.body.group.members).toEqual([
      { userId: t.gus.id, email: 'gus@partner.test', name: 'Gus Guest', role: 'guest' },
      { userId: t.mia.id, email: 'mia@acme.test', name: 'Mia Member', role: 'member' }
    ])
    expect(added.body.group.added).toBeUndefined()
    const twice = await t.call('POST', `${url}/${id}/members`, t.owner.token, {
      userIds: [t.mia.id, t.adam.id]
    })
    expect([twice.body.added, twice.body.group.memberCount]).toEqual([1, 3])

    const stranger = await t.call('POST', `${url}/${id}/members`, t.owner.token, {
      userIds: [t.zoe.id]
    })
    expect([stranger.status, stranger.body]).toEqual([404, { error: 'member_not_found' }])

    const removed = await t.call('POST', `${url}/${id}/members/remove`, t.adam.token, {
      userIds: [t.mia.id, t.zoe.id]
    })
    expect([removed.status, removed.body.removed, removed.body.group.memberCount]).toEqual([
      200, 1, 2
    ])
  })

  it('shows members and guests less, and lets neither change anything', async () => {
    const t = setup()
    const url = `/v1/orgs/${t.acme.id}/groups`
    const finance = (await t.call('POST', url, t.owner.token, { name: 'Finance' })).body.group.id
    const partners = (await t.call('POST', url, t.owner.token, { name: 'Partners' })).body.group.id
    await t.call('POST', `${url}/${finance}/members`, t.owner.token, { userIds: [t.mia.id] })
    await t.call('POST', `${url}/${partners}/members`, t.owner.token, { userIds: [t.gus.id] })

    const forMia = (await t.call('GET', url, t.mia.token)).body.groups
    expect(forMia.map((g: any) => [g.name, g.mine, g.memberCount, g.members])).toEqual([
      ['Finance', true, 1, null],
      ['Partners', false, 1, null]
    ])
    const forGus = (await t.call('GET', url, t.gus.token)).body.groups
    expect(forGus.map((g: any) => g.name)).toEqual(['Partners'])

    const before = JSON.stringify(t.groups.rows)
    for (const who of [t.mia, t.gus]) {
      for (const [method, path, body] of [
        ['POST', url, { name: 'Mine' }],
        ['PATCH', `${url}/${finance}`, { name: 'Mine' }],
        ['DELETE', `${url}/${finance}`, undefined],
        ['POST', `${url}/${finance}/members`, { userIds: [who.id] }],
        ['POST', `${url}/${finance}/members/remove`, { userIds: [t.mia.id] }]
      ] as const) {
        const got = await t.call(method, path, who.token, body)
        expect([method, path, got.status, got.body]).toEqual([
          method,
          path,
          403,
          { error: 'forbidden' }
        ])
      }
    }
    const outsider = await t.call('GET', url, t.zoe.token)
    expect([outsider.status, outsider.body]).toEqual([404, { error: 'org_not_found' }])
    expect((await t.call('GET', url)).status).toBe(401)
    expect(JSON.stringify(t.groups.rows)).toBe(before)
  })

  it('refuses malformed requests, taken names, and groups in a Personal organization', async () => {
    const t = setup()
    const url = `/v1/orgs/${t.acme.id}/groups`
    const id = (await t.call('POST', url, t.owner.token, { name: 'Finance' })).body.group.id
    const bad: [string, string, unknown][] = [
      ['POST', url, {}],
      ['POST', url, { name: '   ' }],
      ['POST', url, { name: 'n'.repeat(81) }],
      ['POST', url, { name: 'Ok', description: 'd'.repeat(301) }],
      ['POST', url, { name: 'Ok', description: 7 }],
      ['POST', url, { name: 'Evil\u202ename' }],
      ['PATCH', `${url}/${id}`, {}],
      ['PATCH', `${url}/${id}`, { name: '' }],
      ['PATCH', `${url}/${id}`, { description: null }],
      ['PATCH', `${url}/not-an-id`, { name: 'X' }],
      ['POST', `${url}/${id}/members`, {}],
      ['POST', `${url}/${id}/members`, { userIds: [] }],
      ['POST', `${url}/${id}/members`, { userIds: 'all' }],
      ['POST', `${url}/${id}/members`, { userIds: [t.mia.id, 'nope'] }],
      ['POST', `${url}/${id}/members`, { userIds: Array.from({ length: 201 }, () => t.mia.id) }],
      ['POST', `${url}/${id}/members/remove`, { userIds: [7] }]
    ]
    for (const [method, path, body] of bad) {
      const got = await t.call(method, path, t.owner.token, body)
      expect([method, path, JSON.stringify(body), got.status, got.body.error]).toEqual([
        method,
        path,
        JSON.stringify(body),
        400,
        'invalid_request'
      ])
    }
    const taken = await t.call('POST', url, t.owner.token, { name: 'finance' })
    expect([taken.status, taken.body]).toEqual([409, { error: 'name_taken' }])
    await t.call('POST', url, t.owner.token, { name: 'Legal' })
    const clash = await t.call('PATCH', `${url}/${id}`, t.owner.token, { name: 'LEGAL' })
    expect([clash.status, clash.body]).toEqual([409, { error: 'name_taken' }])
    const missing = await t.call('PATCH', `${url}/${NOBODY}`, t.owner.token, { name: 'X' })
    expect([missing.status, missing.body]).toEqual([404, { error: 'group_not_found' }])

    const mine = (await t.call('GET', '/v1/orgs', t.zoe.token)).body.organizations[0].id
    const personal = await t.call('POST', `/v1/orgs/${mine}/groups`, t.zoe.token, { name: 'Me' })
    expect([personal.status, personal.body]).toEqual([400, { error: 'personal_org' }])

    expect((await t.call('PUT', url, t.owner.token, {})).status).toBe(405)
    expect((await t.call('GET', `${url}/${id}`, t.owner.token)).status).toBe(405)
    expect((await t.call('GET', `${url}/${id}/members/remove/x`, t.owner.token)).status).toBe(404)
  })

  it('is absent, with its capability, when groups are not wired', async () => {
    const off = setup({ groups: false })
    const got = await off.call('GET', `/v1/orgs/${off.acme.id}/groups`, off.owner.token)
    expect([got.status, got.body]).toEqual([404, { error: 'not_found' }])
    const caps = async (t: ReturnType<typeof setup>) =>
      (await t.call('POST', '/v1/desktop/auth/capabilities', t.owner.token, {})).body.capabilities
        .flags
    expect('octotek.groups' in (await caps(off))).toBe(false)
    expect((await caps(setup()))['octotek.groups']).toBe(true)
  })
})

describe('groups store', () => {
  it('calls the database functions with the person’s own token', async () => {
    const calls: { url: string; auth: string | null; body: any }[] = []
    const answers: unknown[] = [
      null,
      { id: 'g', name: 'Finance' },
      { id: 'g', name: 'Fin' },
      { id: 'g', name: 'Fin', added: 2 },
      { id: 'g', name: 'Fin', removed: 1 },
      { deleted: true, grantsRemoved: 4 }
    ]
    const store = createSupabaseGroupStore(config, (async (url: any, init: any) => {
      calls.push({
        url: String(url).replace(/^.*\/rpc\//, ''),
        auth: new Headers(init.headers).get('authorization'),
        body: JSON.parse(init.body)
      })
      return new Response(JSON.stringify(answers[calls.length - 1]), { status: 200 })
    }) as typeof fetch)
    const ctx = { ip: '203.0.113.9' }
    expect(await store.list('tok', 'org')).toEqual([])
    await store.create('tok', 'org', { name: 'Finance' }, ctx)
    await store.update('tok', 'org', 'g', { description: '' }, ctx)
    expect(await store.addMembers('tok', 'org', 'g', ['u1', 'u2'], ctx)).toEqual({
      group: { id: 'g', name: 'Fin' },
      added: 2
    })
    expect(await store.removeMembers('tok', 'org', 'g', ['u1'])).toEqual({
      group: { id: 'g', name: 'Fin' },
      removed: 1
    })
    expect(await store.remove('tok', 'org', 'g', ctx)).toEqual({ deleted: true, grantsRemoved: 4 })
    expect(calls.every((c) => c.auth === 'Bearer tok')).toBe(true)
    expect(calls.map((c) => [c.url, c.body])).toEqual([
      ['octotek_org_group_list', { p_org: 'org' }],
      [
        'octotek_org_group_create',
        { p_org: 'org', p_name: 'Finance', p_description: null, p_context: ctx }
      ],
      [
        'octotek_org_group_update',
        { p_org: 'org', p_group: 'g', p_name: null, p_description: '', p_context: ctx }
      ],
      [
        'octotek_org_group_members_add',
        { p_org: 'org', p_group: 'g', p_users: ['u1', 'u2'], p_context: ctx }
      ],
      [
        'octotek_org_group_members_remove',
        { p_org: 'org', p_group: 'g', p_users: ['u1'], p_context: null }
      ],
      ['octotek_org_group_delete', { p_org: 'org', p_group: 'g', p_context: ctx }]
    ])
  })

  it('turns a refusal raised by the database into its code', async () => {
    const store = createSupabaseGroupStore(
      config,
      (async () =>
        new Response(JSON.stringify({ code: 'P0001', message: 'name_taken' }), {
          status: 400
        })) as typeof fetch
    )
    await expect(store.create('tok', 'org', { name: 'Finance' })).rejects.toMatchObject({
      code: 'name_taken'
    })
  })
})

describe('groups in the organization console', () => {
  it('lets an owner create a group, add and remove people, rename it and delete it', async () => {
    const t = setup()
    const b = t.browser()
    await b.signIn(t.owner.email)
    expect(await b.text('/company/acme')).toContain('href="/company/acme/groups"')
    const empty = await b.text('/company/acme/groups')
    expect(empty).toContain('No groups yet')
    expect(empty).toContain('Create group')

    const made = await b.post('/company/acme/groups', [
      ['name', 'Finance'],
      ['description', 'People who see the budget']
    ])
    const id = t.groups.rows[0].id
    expect([made.status, made.to]).toEqual([303, `/company/acme/groups/${id}`])
    expect(made.html).toContain('The group Finance was created.')
    expect(made.html).toContain('Nobody is in this group yet')
    // Active people of the organization can be picked; a stranger cannot.
    for (const person of [t.owner, t.adam, t.mia, t.gus]) {
      expect(made.html).toContain(`name="userId" value="${person.id}"`)
    }
    expect(made.html).not.toContain(t.zoe.id)

    const added = await b.post(`/company/acme/groups/${id}/members/add`, [
      ['userId', t.mia.id],
      ['userId', t.gus.id]
    ])
    expect(added.html).toContain('2 members added to Finance.')
    expect(added.html).toContain('mia@acme.test')
    expect(added.html).not.toContain(`type="checkbox" name="userId" value="${t.mia.id}"`)
    expect(await b.text('/company/acme/groups')).toContain('2 members')

    const removed = await b.post(`/company/acme/groups/${id}/members/remove`, [
      ['userId', t.gus.id]
    ])
    expect(removed.html).toContain('1 member removed from Finance.')
    expect(t.groups.rows[0].userIds).toEqual([t.mia.id])

    const saved = await b.post(`/company/acme/groups/${id}/update`, [
      ['name', 'Finance team'],
      ['description', '']
    ])
    expect(saved.html).toContain('The group Finance team was saved.')
    expect(t.groups.rows[0]).toMatchObject({ name: 'Finance team', description: '' })

    const page = await b.text(`/company/acme/groups/${id}`)
    expect(page).toContain('Its knowledge shares are removed.')
    t.groups.rows[0].grants = 2
    const gone = await b.post(`/company/acme/groups/${id}/delete`)
    expect(gone.to).toBe('/company/acme/groups')
    expect(gone.html).toContain('The group was deleted. Its 2 knowledge shares were removed.')
    expect(t.groups.rows).toEqual([])
  })

  it('explains what went wrong and changes nothing', async () => {
    const t = setup()
    const b = t.browser()
    await b.signIn(t.adam.email)
    await b.post('/company/acme/groups', [['name', 'Finance']])
    const id = t.groups.rows[0].id
    const self = `/company/acme/groups/${id}`
    const cases: [string, [string, string][], string, string][] = [
      ['/company/acme/groups', [['name', '']], '/company/acme/groups', 'Enter a group name'],
      [
        '/company/acme/groups',
        [['name', 'FINANCE']],
        '/company/acme/groups',
        'already has that name'
      ],
      [
        `${self}/update`,
        [
          ['name', 'Finance'],
          ['description', 'd'.repeat(301)]
        ],
        self,
        'Keep the description under 300 characters.'
      ],
      [`${self}/members/add`, [], self, 'Choose at least one person to add.'],
      [`${self}/members/add`, [['userId', t.zoe.id]], self, 'no longer a member'],
      [`${self}/members/remove`, [['userId', 'nope']], self, 'Choose who to remove.'],
      [`/company/acme/groups/${NOBODY}/delete`, [], '/company/acme/groups', 'no longer exists']
    ]
    const before = JSON.stringify(t.groups.rows)
    for (const [path, form, to, message] of cases) {
      const got = await b.post(path, form)
      expect([path, got.status, got.to]).toEqual([path, 303, to])
      expect(got.html, path).toContain(message)
    }
    expect(JSON.stringify(t.groups.rows)).toBe(before)
    expect((await b.send(`/company/acme/groups/${NOBODY}`)).headers.get('location')).toBe(
      '/company/acme/groups'
    )
    expect((await b.send(`${self}/nope`, [])).status).toBe(404)
  })

  it('hides the section from members and guests and refuses their forms', async () => {
    const t = setup()
    const admin = t.browser()
    await admin.signIn(t.owner.email)
    await admin.post('/company/acme/groups', [['name', 'Finance']])
    const id = t.groups.rows[0].id
    const before = JSON.stringify(t.groups.rows)
    for (const who of [t.mia, t.gus]) {
      const b = t.browser()
      await b.signIn(who.email)
      expect(await b.text('/company/acme')).not.toContain('/company/acme/groups')
      for (const path of ['/company/acme/groups', `/company/acme/groups/${id}`]) {
        const got = await b.send(path)
        expect(got.status).toBe(403)
        const html = await got.text()
        expect(html).toContain('Only owners and admins can manage groups.')
        expect(html).not.toContain('Finance')
      }
      const tried = await b.post(`/company/acme/groups/${id}/members/add`, [['userId', who.id]])
      expect(tried.status).toBe(303)
      await b.post('/company/acme/groups', [['name', 'Mine']])
      await b.post(`/company/acme/groups/${id}/delete`)
    }
    expect(JSON.stringify(t.groups.rows)).toBe(before)
  })

  it('escapes names and descriptions, and keeps to the product wording', async () => {
    const t = setup()
    const sly = t.fakes.addUser({ email: 'sly@acme.test', name: '<img src=x onerror=alert(1)>' })
    t.fakes.seedMember(t.acme.id, sly.id, 'member')
    const b = t.browser()
    await b.signIn(t.owner.email)
    await b.post('/company/acme/groups', [
      ['name', '<script>alert(1)</script>'],
      ['description', '"><b>bold</b>']
    ])
    const id = t.groups.rows[0].id
    await b.post(`/company/acme/groups/${id}/members/add`, [['userId', sly.id]])
    for (const path of ['/company/acme/groups', `/company/acme/groups/${id}`]) {
      const html = await b.text(path)
      expect(html).not.toContain('<script>alert(1)')
      expect(html).not.toContain('<b>bold</b>')
      expect(html).not.toContain('<img src=x')
      expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
      const words = html.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, ' ')
      expect(words).not.toMatch(/\bOrca\b|\bworkspace\b|\bcompany\b|—|organisation/i)
      expect(words).toContain('Pintella™')
    }
  })

  it('shows no Groups section when groups are not wired', async () => {
    const t = setup({ groups: false })
    const b = t.browser()
    await b.signIn(t.owner.email)
    expect(await b.text('/company/acme')).not.toContain('/company/acme/groups')
    expect((await b.send('/company/acme/groups')).status).toBe(404)
    expect((await b.send('/company/acme/groups', [['name', 'X']])).status).toBe(404)
  })
})
