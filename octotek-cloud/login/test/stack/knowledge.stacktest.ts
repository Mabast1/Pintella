import { createHash, randomBytes } from 'node:crypto'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { docx, pdf, pptx, xlsx } from '../../../knowledge/test/fixtures'
// @ts-expect-error plain JavaScript module without types
import { DEV_CODE, startStack } from '../../scripts/local-stack/stack.mjs'

type Stack = {
  publicUrl: string
  supabaseUrl: string
  databaseUrl: string
  anonKey: string
  knowledge: { idle(): Promise<unknown>; sweep(): Promise<void> }
  stop: () => Promise<void>
}
type Person = { id: string; email: string; token: string }
type Reply = { status: number; body: any; headers: Headers; bytes: Uint8Array }

let stack: Stack
let db: pg.Client

async function send(url: string, init: RequestInit & { json?: unknown } = {}): Promise<Reply> {
  const { json, ...rest } = init
  const response = await fetch(url, {
    ...rest,
    headers: {
      ...(json === undefined ? {} : { 'content-type': 'application/json' }),
      ...rest.headers
    },
    body: json === undefined ? rest.body : JSON.stringify(json)
  })
  const bytes = new Uint8Array(await response.arrayBuffer())
  const text = new TextDecoder().decode(bytes)
  let body: unknown = text
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    // Not JSON (a file download).
  }
  return { status: response.status, body, headers: response.headers, bytes }
}

async function signIn(email: string): Promise<Person> {
  const auth = `${stack.supabaseUrl}/auth/v1`
  const headers = { apikey: stack.anonKey }
  await send(`${auth}/otp`, { method: 'POST', headers, json: { email, create_user: true } })
  const session = await send(`${auth}/verify`, {
    method: 'POST',
    headers,
    json: { type: 'email', email, token: DEV_CODE }
  })
  expect(session.status, JSON.stringify(session.body)).toBe(200)
  return { id: session.body.user.id, email, token: session.body.access_token }
}

const auth = (person: Person) => ({ authorization: `Bearer ${person.token}` })
const kb = (person: Person, method: string, path: string, json?: unknown): Promise<Reply> =>
  send(`${stack.publicUrl}/v1/knowledge${path}`, { method, headers: auth(person), json })
const rest = (person: Person, method: string, path: string, json?: unknown): Promise<Reply> =>
  send(`${stack.supabaseUrl}/rest/v1/${path}`, {
    method,
    headers: { apikey: stack.anonKey, ...auth(person) },
    json
  })

const tokenHash = () => randomBytes(32).toString('hex')
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString()

async function join(owner: Person, org: string, person: Person, role: string): Promise<void> {
  const hash = tokenHash()
  const invited = await rest(owner, 'POST', 'rpc/octotek_org_invite_create', {
    p_org: org,
    p_email: person.email,
    p_role: role,
    p_token_hash: hash,
    p_expires_at: inDays(7)
  })
  expect(invited.status, JSON.stringify(invited.body)).toBe(200)
  const accepted = await rest(person, 'POST', 'rpc/octotek_org_invite_accept', {
    p_token_hash: hash
  })
  expect(accepted.status, JSON.stringify(accepted.body)).toBe(200)
}

/** The app's upload: announce the file, then send its bytes. */
async function upload(
  person: Person,
  org: string,
  parentId: string,
  name: string,
  bytes: Uint8Array,
  sent: Uint8Array = bytes,
  importId?: string
): Promise<{ begin: Reply; put: Reply | null }> {
  const begin = await kb(person, 'POST', `/orgs/${org}/uploads`, {
    importId,
    parentId,
    name,
    bytes: bytes.byteLength,
    mime: 'application/octet-stream',
    sha256: createHash('sha256').update(bytes).digest('hex')
  })
  if (begin.status !== 201) {
    return { begin, put: null }
  }
  const put = await send(`${stack.publicUrl}${begin.body.uploadPath}`, {
    method: 'PUT',
    headers: auth(person),
    body: Buffer.from(sent)
  })
  return { begin, put }
}

const search = async (person: Person, org: string, query: string) =>
  (await kb(person, 'POST', `/orgs/${org}/search`, { query, via: 'cli' })).body.results as Array<{
    title: string
    path: string[]
    content: string
    pageFrom: number | null
    heading: string | null
    itemId: string
    chunkIndex: number
  }>

beforeAll(async () => {
  stack = await startStack({
    database: `octotek_kbstack_${process.pid}`,
    temporary: true,
    quiet: true
  })
  db = new pg.Client({ connectionString: stack.databaseUrl })
  await db.connect()
})

afterAll(async () => {
  await db?.end()
  await stack?.stop()
})

describe('knowledge over real HTTP: upload, read, search, access', () => {
  let ava: Person
  let ben: Person
  let gil: Person
  let zoe: Person
  let org: string
  let handbook: string
  let board: string
  const files: Record<string, string> = {}

  beforeAll(async () => {
    ava = await signIn('ava@acme.test')
    ben = await signIn('ben@acme.test')
    gil = await signIn('gil@partner.test')
    zoe = await signIn('zoe@elsewhere.test')
    const staff = await signIn('staff@octotek.io')
    await db.query('insert into public.octotek_staff (user_id, email) values ($1, $2)', [
      staff.id,
      staff.email
    ])
    const hash = tokenHash()
    const created = await db.query(
      `select public.octotek_staff_org_create(
         p_staff_user => $1, p_staff_email => $2, p_name => 'Acme', p_slug => 'acme',
         p_plan_key => 'team', p_seat_limit => 10, p_owner_email => $3, p_billing_email => null,
         p_notes => null, p_token_hash => $4, p_expires_at => $5) as org`,
      [staff.id, staff.email, ava.email, hash, inDays(7)]
    )
    org = created.rows[0].org.id
    await rest(ava, 'POST', 'rpc/octotek_org_invite_accept', { p_token_hash: hash })
    await join(ava, org, ben, 'member')
    await join(ava, org, gil, 'guest')
  })

  it('tells the app the feature is on, and refuses calls without a sign-in', async () => {
    const caps = await send(`${stack.publicUrl}/v1/desktop/auth/capabilities`, {
      method: 'POST',
      headers: auth(ava),
      json: {}
    })
    expect(caps.body.capabilities.flags['octotek.knowledge']).toBe(true)
    const health = await send(`${stack.publicUrl}/v1/knowledge/health`)
    expect(health.body).toMatchObject({ ok: true, maxFileBytes: 26214400 })
    const anonymous = await send(`${stack.publicUrl}/v1/knowledge/orgs/${org}/items`)
    expect([anonymous.status, anonymous.body]).toEqual([401, { error: 'not_signed_in' }])
    const forged = await send(`${stack.publicUrl}/v1/knowledge/orgs/${org}/items`, {
      headers: { authorization: 'Bearer not-a-real-token' }
    })
    expect(forged.status).toBe(401)
  })

  it('takes real Word, PDF, PowerPoint, Excel and Markdown files and makes them searchable', async () => {
    const dept = await kb(ava, 'POST', `/orgs/${org}/folders`, { parentId: null, name: 'Company' })
    expect(dept.status, JSON.stringify(dept.body)).toBe(201)
    const folder = await kb(ava, 'POST', `/orgs/${org}/folders`, {
      parentId: dept.body.id,
      name: 'Handbook'
    })
    handbook = folder.body.id
    const sources: Record<string, Uint8Array> = {
      'leave-policy.docx': docx([
        { heading: 1, text: 'Leave policy' },
        { text: 'Every employee receives twenty five days of annual leave per calendar year.' },
        { text: 'Unused days carry over until the end of March, after which they expire.' },
        { text: 'Ask your manager at least two weeks ahead for any leave longer than three days.' },
        { heading: 2, text: 'Parental leave' },
        { text: 'Parental leave is sixteen weeks at full pay for all parents.' }
      ]),
      'travel-policy.pdf': pdf([
        [
          { text: 'Travel policy', size: 20 },
          { text: 'Flights under six hours are booked in economy class.' },
          { text: 'Longer flights may be booked in premium economy with approval.' },
          { text: 'Book at least fourteen days ahead through the travel desk.' },
          { text: 'Keep every receipt and file the claim within thirty days.' }
        ],
        [
          { text: 'Hotels', size: 16 },
          { text: 'The nightly hotel cap is two hundred dollars in every city.' }
        ]
      ]),
      'roadmap.pptx': pptx([
        { title: 'Roadmap', body: ['Launch the knowledge search in spring'] },
        { title: 'Risks', body: ['The embedding vendor contract renews in August'] }
      ]),
      'price-list.xlsx': xlsx([
        {
          name: 'Prices',
          rows: [
            ['Product', 'Price'],
            ['Standing desk', 480],
            ['Monitor arm', 95]
          ]
        }
      ]),
      'onboarding.md': new TextEncoder().encode(
        '# Onboarding\n\n## Laptop\n\nNew starters collect their laptop from the front desk on day one.\n'
      )
    }
    for (const [name, bytes] of Object.entries(sources)) {
      const sent = await upload(ava, org, handbook, name, bytes)
      expect(
        sent.put?.status,
        `${name}: ${JSON.stringify(sent.put?.body ?? sent.begin.body)}`
      ).toBe(200)
      files[name] = sent.begin.body.item.id
    }
    await stack.knowledge.idle()

    const listed = await kb(ben, 'GET', `/orgs/${org}/items?parent=${handbook}`)
    expect(listed.body.items.map((item: any) => [item.name, item.file.status, item.level])).toEqual(
      Object.keys(sources)
        .sort()
        .map((name) => [name, 'ready', 'viewer'])
    )
    const byName = Object.fromEntries(listed.body.items.map((item: any) => [item.name, item.file]))
    expect(byName['travel-policy.pdf'].pages).toBe(2)
    expect(byName['roadmap.pptx'].pages).toBe(2)

    const hotel = await search(ben, org, 'What is the nightly hotel cap?')
    expect(hotel[0]).toMatchObject({
      title: 'travel-policy.pdf',
      path: ['Company', 'Handbook'],
      pageFrom: 2,
      heading: 'Travel policy > Hotels'
    })
    expect((await search(ben, org, 'parental leave weeks'))[0]).toMatchObject({
      title: 'leave-policy.docx',
      heading: 'Leave policy > Parental leave'
    })
    expect((await search(ben, org, 'embedding vendor contract'))[0]).toMatchObject({
      title: 'roadmap.pptx',
      pageFrom: 2
    })
    expect((await search(ben, org, 'standing desk price'))[0].content).toContain(
      '| Standing desk | 480 |'
    )
    expect((await search(ben, org, 'where do I collect my laptop'))[0].title).toBe('onboarding.md')

    const section = await kb(ben, 'POST', `/orgs/${org}/read`, {
      itemId: files['leave-policy.docx'],
      chunkIndex: 0,
      via: 'agent'
    })
    expect(section.body.passages.map((passage: any) => passage.heading)).toEqual([
      'Leave policy',
      'Leave policy > Parental leave'
    ])
  })

  it('hands a Viewer the original file as a download, byte for byte', async () => {
    const got = await send(
      `${stack.publicUrl}/v1/knowledge/orgs/${org}/items/${files['onboarding.md']}/content`,
      { headers: auth(ben) }
    )
    expect(got.status).toBe(200)
    expect(new TextDecoder().decode(got.bytes)).toContain('front desk on day one')
    expect(got.headers.get('content-disposition')).toContain('attachment; filename="onboarding.md"')
    expect(got.headers.get('x-content-type-options')).toBe('nosniff')
    expect(got.headers.get('content-type')).toBe('application/octet-stream')
  })

  it('keeps guests and other organizations out, through the API and straight at the database', async () => {
    for (const person of [gil, zoe]) {
      const expected = person === gil ? 'item_not_found' : 'org_not_found'
      const listed = await kb(person, 'GET', `/orgs/${org}/items?parent=${handbook}`)
      expect([listed.status, listed.body.error]).toEqual([404, expected])
      const file = await send(
        `${stack.publicUrl}/v1/knowledge/orgs/${org}/items/${files['onboarding.md']}/content`,
        { headers: auth(person) }
      )
      expect([file.status, file.body.error]).toEqual([404, expected])
      // A token lifted from the app and used directly against the Data API.
      for (const table of ['octotek_kb_chunks', 'octotek_kb_items', 'octotek_kb_versions']) {
        const rows = await rest(person, 'GET', `${table}?select=org_id&org_id=eq.${org}`)
        expect(rows.body, table).toEqual([])
      }
    }
    expect(await search(gil, org, 'nightly hotel cap')).toEqual([])
    expect((await kb(zoe, 'POST', `/orgs/${org}/search`, { query: 'hotel' })).body).toEqual({
      error: 'org_not_found'
    })
    expect((await rest(ben, 'GET', 'octotek_kb_versions?select=storage_key')).status).toBe(403)
    expect((await rest(ben, 'POST', 'rpc/octotek_kb_worker_sweep', {})).status).toBe(403)
    expect((await rest(ben, 'POST', 'octotek_kb_items', { org_id: org })).status).toBe(403)
  })

  it('restricts a folder: the member loses it on the next search, everywhere', async () => {
    const folder = await kb(ava, 'POST', `/orgs/${org}/folders`, {
      parentId: handbook,
      name: 'Board'
    })
    board = folder.body.id
    const sent = await upload(
      ava,
      org,
      board,
      'acquisition.txt',
      new TextEncoder().encode(
        'The board approved the acquisition of Bolt for nine million dollars.'
      )
    )
    expect(sent.put?.status).toBe(200)
    await stack.knowledge.idle()
    expect((await search(ben, org, 'acquisition of Bolt'))[0]?.title).toBe('acquisition.txt')

    expect((await kb(ava, 'POST', `/orgs/${org}/items/${board}/access/restrict`)).status).toBe(200)
    const removed = await kb(ava, 'POST', `/orgs/${org}/items/${board}/access/remove`, {
      principalType: 'everyone'
    })
    expect(removed.status, JSON.stringify(removed.body)).toBe(200)

    const after = await search(ben, org, 'acquisition of Bolt nine million')
    expect(after.map((hit) => hit.title)).not.toContain('acquisition.txt')
    const raw = await rest(
      ben,
      'GET',
      'octotek_kb_chunks?select=content&content=ilike.*acquisition*'
    )
    expect(raw.body).toEqual([])
    const names = (await kb(ben, 'GET', `/orgs/${org}/items?parent=${handbook}`)).body.items.map(
      (item: any) => item.name
    )
    expect(names).not.toContain('Board')
    expect((await search(ava, org, 'acquisition of Bolt'))[0]?.title).toBe('acquisition.txt')

    // Shared with the guest alone: found, with no folder names leaking into the path.
    const shared = await kb(ava, 'POST', `/orgs/${org}/items/${sent.begin.body.item.id}/access`, {
      principalType: 'user',
      principalId: gil.id,
      level: 'viewer'
    })
    expect(shared.status, JSON.stringify(shared.body)).toBe(200)
    const guestHit = (await search(gil, org, 'acquisition of Bolt'))[0]
    expect([guestHit.title, guestHit.path]).toEqual(['acquisition.txt', []])
  })

  it('imports a folder: plan, begin, upload inside the import, counts, finish', async () => {
    const dept = await kb(ava, 'POST', `/orgs/${org}/folders`, { parentId: null, name: 'Imports' })
    const text = (words: string) => new TextEncoder().encode(words)
    const expenses = text('Expense claims above five hundred dollars need a director to sign.')
    const visa = text('# Visas\n\nApply for a business visa six weeks before any trip to Brazil.\n')
    const body = {
      targetId: dept.body.id,
      sourceKind: 'folder',
      sourceName: 'Policies 2026',
      entries: [
        { path: 'Policies/expenses.txt', bytes: expenses.byteLength },
        { path: 'Policies/Travel/visa.md', bytes: visa.byteLength },
        { path: 'Policies/notes.txt', bytes: 40 },
        { path: 'Policies/.DS_Store', bytes: 6148 },
        { path: 'setup.exe', bytes: 900 }
      ]
    }
    const denied = await kb(ben, 'POST', `/orgs/${org}/imports/plan`, body)
    expect([denied.status, denied.body]).toEqual([403, { error: 'forbidden' }])

    const plan = await kb(ava, 'POST', `/orgs/${org}/imports/plan`, body)
    expect(plan.status, JSON.stringify(plan.body)).toBe(200)
    expect(plan.body).toMatchObject({
      foldersToCreate: ['Policies', 'Policies/Travel'],
      files: [
        { path: 'Policies/expenses.txt', action: 'upload' },
        { path: 'Policies/Travel/visa.md', action: 'upload' },
        { path: 'Policies/notes.txt', action: 'upload' },
        { path: 'Policies/.DS_Store', action: 'skip', reason: 'ignored' },
        { path: 'setup.exe', action: 'skip', reason: 'unsupported_type' }
      ],
      totals: {
        foldersToCreate: 2,
        filesToUpload: 3,
        filesSkipped: 2,
        bytesToUpload: expenses.byteLength + visa.byteLength + 40
      }
    })
    // A plan writes nothing.
    const untouched = await kb(ava, 'GET', `/orgs/${org}/items?parent=${dept.body.id}`)
    expect(untouched.body.items).toEqual([])

    const begun = await kb(ava, 'POST', `/orgs/${org}/imports`, body)
    expect(begun.status, JSON.stringify(begun.body)).toBe(201)
    const importId = begun.body.importId as string
    expect(Object.keys(begun.body.folders).sort()).toEqual(['Policies', 'Policies/Travel'])
    expect(begun.body.totals).toMatchObject({ foldersCreated: 2, filesPlanned: 3, filesWaiting: 3 })
    const planned = Object.fromEntries(begun.body.files.map((file: any) => [file.path, file]))
    expect(planned['Policies/Travel/visa.md']).toMatchObject({
      action: 'upload',
      name: 'visa.md',
      parentId: begun.body.folders['Policies/Travel']
    })
    expect(planned['setup.exe']).toMatchObject({ action: 'skip', reason: 'unsupported_type' })

    // Only a file the import planned, in the folder it planned it for, can carry its id.
    const stray = await upload(ava, org, dept.body.id, 'stray.txt', text('x'), text('x'), importId)
    expect([stray.begin.status, stray.begin.body]).toEqual([404, { error: 'import_not_found' }])
    for (const [path, bytes] of [
      ['Policies/expenses.txt', expenses],
      ['Policies/Travel/visa.md', visa]
    ] as const) {
      const file = planned[path]
      const sent = await upload(ava, org, file.parentId, file.name, bytes, bytes, importId)
      expect(sent.put?.status, JSON.stringify(sent.put?.body ?? sent.begin.body)).toBe(200)
    }
    await stack.knowledge.idle()

    const running = await kb(ava, 'GET', `/orgs/${org}/imports/${importId}`)
    expect(running.status).toBe(200)
    expect(running.body).toMatchObject({
      id: importId,
      status: 'running',
      sourceKind: 'folder',
      sourceName: 'Policies 2026',
      targetItemId: dept.body.id,
      createdByEmail: ava.email,
      totals: {
        foldersCreated: 2,
        filesPlanned: 3,
        filesWaiting: 1,
        filesProcessing: 0,
        filesDone: 2,
        filesFailed: 0,
        filesSkipped: 2
      }
    })
    expect(running.body.report.map((row: any) => [row.path, row.outcome, row.reason])).toEqual([
      ['Policies/.DS_Store', 'skipped', 'ignored'],
      ['setup.exe', 'skipped', 'unsupported_type']
    ])
    expect((await search(ben, org, 'business visa for Brazil'))[0]).toMatchObject({
      title: 'visa.md',
      path: ['Imports', 'Policies', 'Travel']
    })

    const hidden = await kb(ben, 'GET', `/orgs/${org}/imports/${importId}`)
    expect([hidden.status, hidden.body]).toEqual([404, { error: 'import_not_found' }])
    expect((await kb(ben, 'GET', `/orgs/${org}/imports`)).body).toEqual({ imports: [] })

    const finished = await kb(ava, 'POST', `/orgs/${org}/imports/${importId}/finish`, {})
    expect(finished.status, JSON.stringify(finished.body)).toBe(200)
    expect(finished.body).toMatchObject({
      status: 'done',
      totals: { filesWaiting: 0, filesDone: 2, filesSkipped: 3 }
    })
    expect(finished.body.finishedAt).toBeTruthy()
    const report = (await kb(ava, 'GET', `/orgs/${org}/imports/${importId}`)).body.report
    expect(report.map((row: any) => [row.path, row.reason])).toContainEqual([
      'Policies/notes.txt',
      'not_uploaded'
    ])
    const listed = await kb(ava, 'GET', `/orgs/${org}/imports`)
    expect(listed.body.imports.map((row: any) => [row.id, row.status])).toEqual([
      [importId, 'done']
    ])
    const late = await upload(
      ava,
      org,
      planned['Policies/notes.txt'].parentId,
      'notes.txt',
      text('late'),
      text('late'),
      importId
    )
    expect(late.begin.body).toEqual({ error: 'import_not_found' })
  })

  it('shares a restricted folder with a group: members find it, and lose it when removed', async () => {
    const groups = (method: string, tail: string, json?: unknown) =>
      send(`${stack.publicUrl}/v1/orgs/${org}/groups${tail}`, { method, headers: auth(ava), json })
    const caps = await send(`${stack.publicUrl}/v1/desktop/auth/capabilities`, {
      method: 'POST',
      headers: auth(ava),
      json: {}
    })
    expect(caps.body.capabilities.flags['octotek.groups']).toBe(true)

    const made = await groups('POST', '', { name: 'Legal team', description: 'Contracts' })
    expect(made.status, JSON.stringify(made.body)).toBe(201)
    const group = made.body.group.id as string
    const added = await groups('POST', `/${group}/members`, { userIds: [ben.id] })
    expect(added.status, JSON.stringify(added.body)).toBe(200)
    expect([added.body.added, added.body.group.memberCount]).toEqual([1, 1])
    expect(added.body.group.members.map((member: any) => member.email)).toEqual([ben.email])
    const byMember = await send(`${stack.publicUrl}/v1/orgs/${org}/groups`, {
      method: 'POST',
      headers: auth(ben),
      json: { name: 'Mine' }
    })
    expect([byMember.status, byMember.body]).toEqual([403, { error: 'forbidden' }])

    const folder = await kb(ava, 'POST', `/orgs/${org}/folders`, {
      parentId: handbook,
      name: 'Contracts'
    })
    const contracts = folder.body.id as string
    const sent = await upload(
      ava,
      org,
      contracts,
      'supplier.txt',
      new TextEncoder().encode('The supplier contract with Northwind ends in October.')
    )
    expect(sent.put?.status).toBe(200)
    await stack.knowledge.idle()
    await kb(ava, 'POST', `/orgs/${org}/items/${contracts}/access/restrict`)
    await kb(ava, 'POST', `/orgs/${org}/items/${contracts}/access/remove`, {
      principalType: 'everyone'
    })
    const finds = async (person: Person) =>
      (await search(person, org, 'supplier contract with Northwind')).map((hit) => hit.title)
    expect(await finds(ben)).not.toContain('supplier.txt')

    const shared = await kb(ava, 'POST', `/orgs/${org}/items/${contracts}/access`, {
      principalType: 'group',
      principalId: group,
      level: 'viewer'
    })
    expect(shared.status, JSON.stringify(shared.body)).toBe(200)
    expect(shared.body.entries).toContainEqual(
      expect.objectContaining({
        principalType: 'group',
        principalId: group,
        name: 'Legal team',
        memberCount: 1,
        level: 'viewer',
        inherited: false
      })
    )
    expect((await finds(ben))[0]).toBe('supplier.txt')
    expect(await finds(gil)).not.toContain('supplier.txt')
    const unknown = await kb(ava, 'POST', `/orgs/${org}/items/${contracts}/access`, {
      principalType: 'group',
      principalId: ben.id,
      level: 'viewer'
    })
    expect([unknown.status, unknown.body]).toEqual([404, { error: 'group_not_found' }])

    const removed = await groups('POST', `/${group}/members/remove`, { userIds: [ben.id] })
    expect([removed.status, removed.body.removed]).toEqual([200, 1])
    expect(await finds(ben)).not.toContain('supplier.txt')

    const listed = await groups('GET', '')
    expect(listed.body.groups.map((row: any) => [row.name, row.memberCount])).toEqual([
      ['Legal team', 0]
    ])
    const gone = await groups('DELETE', `/${group}`)
    expect([gone.status, gone.body]).toEqual([200, { deleted: true, grantsRemoved: 1 }])
    const access = await kb(ava, 'GET', `/orgs/${org}/items/${contracts}/access`)
    expect(access.body.entries.map((entry: any) => entry.principalType)).not.toContain('group')
  })

  it('refuses bad uploads and says why a file could not be read', async () => {
    const good = new TextEncoder().encode('real content')
    const tampered = await upload(
      ava,
      org,
      handbook,
      'tampered.txt',
      good,
      new TextEncoder().encode('other content')
    )
    expect([tampered.put?.status, tampered.put?.body]).toEqual([400, { error: 'upload_mismatch' }])
    const exe = await upload(ava, org, handbook, 'tool.exe', good)
    expect([exe.begin.status, exe.begin.body]).toEqual([415, { error: 'unsupported_type' }])
    const byMember = await upload(ben, org, handbook, 'mine.txt', good)
    expect([byMember.begin.status, byMember.begin.body]).toEqual([403, { error: 'forbidden' }])

    const scanned = await upload(ava, org, handbook, 'scanned.pdf', pdf([[]]))
    expect(scanned.put?.status).toBe(200)
    await stack.knowledge.idle()
    const names = (await kb(ava, 'GET', `/orgs/${org}/items?parent=${handbook}`)).body.items
    expect(names.map((item: any) => item.name)).not.toContain('tampered.txt')
    const failed = names.find((item: any) => item.name === 'scanned.pdf')
    expect([failed.file.status, failed.file.errorCode]).toEqual(['failed', 'no_text'])
  })

  it('imports again to retry a file that could not be read, and keeps the files the app skipped', async () => {
    const dept = await kb(ava, 'POST', `/orgs/${org}/folders`, { parentId: null, name: 'Retries' })
    const first = await upload(ava, org, dept.body.id, 'memo.pdf', pdf([[]]))
    expect(first.put?.status).toBe(200)
    await stack.knowledge.idle()
    const real = pdf([[{ text: 'The retried memo says the warehouse moves to Tacoma in March.' }]])
    const body = {
      targetId: dept.body.id,
      sourceKind: 'zip',
      sourceName: 'Memos',
      entries: [
        { path: 'memo.pdf', bytes: real.byteLength },
        { path: 'never.txt', bytes: 20 }
      ]
    }
    const plan = await kb(ava, 'POST', `/orgs/${org}/imports/plan`, body)
    expect(plan.body.files[0]).toEqual({ path: 'memo.pdf', action: 'upload', replaces: true })
    expect(plan.body.totals).toMatchObject({ filesToUpload: 2, filesToReplace: 1 })

    const localSkips = [
      { path: '../outside.txt', reason: 'unsafe_path' },
      { path: 'shortcut.lnk', reason: 'link' }
    ]
    const bad = await kb(ava, 'POST', `/orgs/${org}/imports`, {
      ...body,
      localSkips: [{ path: 'a', reason: 'whatever' }]
    })
    expect([bad.status, bad.body]).toEqual([400, { error: 'invalid_request' }])
    const begun = await kb(ava, 'POST', `/orgs/${org}/imports`, { ...body, localSkips })
    expect(begun.status, JSON.stringify(begun.body)).toBe(201)
    const importId = begun.body.importId as string
    expect(begun.body.files).toHaveLength(2)
    expect(begun.body.files[0]).toMatchObject({
      itemId: first.begin.body.item.id,
      name: 'memo.pdf'
    })
    expect(begun.body.totals).toMatchObject({ filesPlanned: 2, filesSkipped: 2 })

    const announce = await kb(ava, 'POST', `/orgs/${org}/uploads`, {
      importId,
      itemId: begun.body.files[0].itemId,
      name: 'memo.pdf',
      bytes: real.byteLength,
      mime: 'application/pdf',
      sha256: createHash('sha256').update(real).digest('hex')
    })
    expect(announce.status, JSON.stringify(announce.body)).toBe(201)
    expect(announce.body.item.id).toBe(first.begin.body.item.id)
    const put = await send(`${stack.publicUrl}${announce.body.uploadPath}`, {
      method: 'PUT',
      headers: auth(ava),
      body: Buffer.from(real)
    })
    expect(put.status).toBe(200)
    await stack.knowledge.idle()
    expect((await search(ava, org, 'warehouse moves to Tacoma'))[0]).toMatchObject({
      title: 'memo.pdf',
      path: ['Retries']
    })

    const canceled = await kb(ava, 'POST', `/orgs/${org}/imports/${importId}/finish`, {
      canceled: true
    })
    expect(canceled.body).toMatchObject({
      status: 'canceled',
      totals: { filesDone: 1, filesFailed: 0, filesSkipped: 3, filesWaiting: 0 }
    })
    const report = (await kb(ava, 'GET', `/orgs/${org}/imports/${importId}`)).body.report
    expect(report.map((row: any) => [row.path, row.outcome, row.reason])).toEqual([
      ['never.txt', 'skipped', 'canceled'],
      ['../outside.txt', 'skipped', 'unsafe_path'],
      ['shortcut.lnk', 'skipped', 'link']
    ])
  })

  it('deletes for good: gone from search, and the stored file is removed by the sweep', async () => {
    const id = files['price-list.xlsx']
    const early = await kb(ava, 'DELETE', `/orgs/${org}/items/${id}`)
    expect([early.status, early.body]).toEqual([409, { error: 'not_in_trash' }])
    await kb(ava, 'POST', `/orgs/${org}/items/${id}/trash`)
    const trash = await kb(ava, 'GET', `/orgs/${org}/items?trashed=1`)
    expect(trash.body.items.map((item: any) => item.name)).toEqual(['price-list.xlsx'])
    expect((await kb(ava, 'DELETE', `/orgs/${org}/items/${id}`)).status).toBe(200)
    expect((await search(ava, org, 'standing desk price')).map((hit) => hit.title)).not.toContain(
      'price-list.xlsx'
    )
    const queued = async () =>
      (await db.query('select count(*)::int as n from public.octotek_kb_blob_deletes')).rows[0].n
    expect(await queued()).toBeGreaterThan(0)
    await stack.knowledge.sweep()
    expect(await queued()).toBe(0)
  })

  it('gives everyone a private library in their Personal space', async () => {
    const dept = await kb(zoe, 'POST', `/orgs/${zoe.id}/folders`, { parentId: null, name: 'Notes' })
    expect(dept.status, JSON.stringify(dept.body)).toBe(201)
    const sent = await upload(
      zoe,
      zoe.id,
      dept.body.id,
      'recipe.txt',
      new TextEncoder().encode('Sourdough needs a starter fed twice a day.')
    )
    expect(sent.put?.status).toBe(200)
    await stack.knowledge.idle()
    expect((await search(zoe, zoe.id, 'sourdough starter'))[0].title).toBe('recipe.txt')
    expect((await kb(ava, 'POST', `/orgs/${zoe.id}/search`, { query: 'sourdough' })).status).toBe(
      404
    )
    const share = await kb(zoe, 'POST', `/orgs/${zoe.id}/items/${dept.body.id}/access`, {
      principalType: 'everyone',
      level: 'viewer'
    })
    expect([share.status, share.body]).toEqual([409, { error: 'personal_org' }])
  })
})
