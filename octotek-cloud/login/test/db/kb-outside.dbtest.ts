import { createHash, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  as,
  auditActions,
  closePool,
  invite,
  join,
  makeCompany,
  makePerson,
  outcome,
  rpc,
  sql,
  type Organization,
  type Person,
  type Who
} from './helpers'
import {
  MODEL,
  department,
  file,
  folder,
  search,
  share,
  unshare,
  vector,
  type Item
} from './kb-helpers'

afterAll(closePool)

const hash = (code: string) => createHash('sha256').update(code).digest('hex')

type Outside = {
  on: boolean
  staffOn: boolean
  orgOn: boolean
  localOn: boolean
  suspended: boolean
  blocked: boolean
  blockedPeople: Array<{ userId: string; email: string; blockedBy: string }> | null
  requestedAt: string | null
  requestedBy: string | null
  departments: Array<{ id: string; name: string; keptOut: boolean }> | null
  connections: Array<{ id: string; app: string; email: string; requests: number; blocks: boolean }>
}
type Connected = { connectionId: string; orgId: string; userId: string }

const get = (who: Who, org: string) => rpc<Outside>(who, 'octotek_kb_outside_get', { p_org: org })
const staffSet = (org: Organization, on: boolean | null) =>
  rpc('service', 'octotek_staff_outside_set', { ...org.staff, p_org: org.id, p_on: on })
const update = (
  who: Who,
  org: string,
  change: { on?: boolean; local?: boolean; keepOut?: string[]; letIn?: string[] } = {}
) =>
  rpc<Outside>(who, 'octotek_kb_outside_update', {
    p_org: org,
    p_on: change.on ?? null,
    p_local: change.local ?? null,
    p_keep_out: change.keepOut ?? [],
    p_let_in: change.letIn ?? []
  })
/** Both switches: OctoTEK allows it, then the owner starts it. */
async function openUp(org: Organization): Promise<void> {
  await staffSet(org, true)
  await update(org.owner, org.id, { on: true })
}
const start = async (org: string, app = 'claude'): Promise<string> =>
  (
    await rpc('service', 'octotek_kb_worker_outside_start', {
      p_org: org,
      p_app: app,
      p_client_name: 'Claude',
      p_return_host: 'claude.ai'
    })
  ).id
const approve = (who: Who, signIn: string, code: string) =>
  rpc(who, 'octotek_kb_outside_approve', { p_sign_in: signIn, p_code_hash: hash(code) })
const finish = (signIn: string, code: string) =>
  rpc<Connected>('service', 'octotek_kb_worker_outside_finish', {
    p_sign_in: signIn,
    p_code_hash: hash(code)
  })
async function connect(who: Person, org: string, app = 'claude'): Promise<Connected> {
  const signIn = await start(org, app)
  await approve(who, signIn, 'code')
  return finish(signIn, 'code')
}
const check = (c: Connected, org = c.orgId) =>
  outcome(
    rpc('service', 'octotek_kb_worker_outside_check', { p_connection: c.connectionId, p_org: org })
  )
const find = async (c: Connected, query: string, axis?: number): Promise<string[]> =>
  (
    await rpc('service', 'octotek_kb_worker_outside_search', {
      p_connection: c.connectionId,
      p_org: c.orgId,
      p_query: query,
      p_embedding: axis === undefined ? null : vector(axis, 0.01),
      p_model: axis === undefined ? null : MODEL,
      p_min_similarity: 0.5
    })
  ).results.map((hit: { title: string }) => hit.title)
const read = (c: Connected, item: string, from = 0, limit = 40) =>
  rpc('service', 'octotek_kb_worker_outside_read', {
    p_connection: c.connectionId,
    p_org: c.orgId,
    p_item: item,
    p_from: from,
    p_limit: limit
  })

let org: Organization
let admin: Person
let member: Person
let other: Person
let guest: Person
let open: Item
let closed: Item
let openFile: string
let closedFile: string

beforeAll(async () => {
  org = await makeCompany(20)
  admin = await join(org, 'admin')
  member = await join(org, 'member')
  other = await join(org, 'member')
  guest = await join(org, 'guest')
  open = await department(org.owner, org.id, 'Handbook')
  closed = await department(org.owner, org.id, 'Salaries', false)
  openFile = (
    await file(org.owner, org.id, open.id, 'holiday.txt', [
      { content: 'Zebra holiday rules', axis: 3 },
      { content: 'Second part', axis: 9 },
      { content: 'Third part', axis: 10 }
    ])
  ).item.id
  closedFile = (
    await file(org.owner, org.id, closed.id, 'bands.txt', [{ content: 'Zebra pay bands', axis: 3 }])
  ).item.id
})

describe('the switch', () => {
  it('is off for a new organization, for every way in', async () => {
    const fresh = await makeCompany()
    expect(await get(fresh.owner, fresh.id)).toMatchObject({
      on: false,
      staffOn: false,
      connections: []
    })
    expect(await rpc('service', 'octotek_kb_worker_outside_org', { p_slug: fresh.slug })).toBeNull()
    expect(await outcome(start(fresh.id))).toBe('outside_off')
  })

  it('cannot be switched on by the organization, only asked for', async () => {
    const fresh = await makeCompany()
    const plain = await join(fresh, 'member')
    expect(await outcome(update(fresh.owner, fresh.id))).toBe('outside_off')
    const ask = (who: Who) =>
      rpc<Outside>(who, 'octotek_kb_outside_ask', { p_org: fresh.id, p_note: 'For the sales team' })
    expect(await outcome(ask(plain))).toBe('forbidden')
    const asked = await ask(fresh.owner)
    expect(asked).toMatchObject({ on: false, staffOn: false, requestedBy: fresh.owner.email })
    expect((await get(plain, fresh.id)).requestedAt).toBeNull()

    const waiting = async () =>
      (await rpc('service', 'octotek_staff_outside_requests')).filter(
        (row: { orgId: string }) => row.orgId === fresh.id
      )
    expect(await waiting()).toMatchObject([
      { requestedBy: fresh.owner.email, requestNote: 'For the sales team' }
    ])
    expect(await staffSet(fresh, true)).toMatchObject({ staffOn: true, requestedAt: null })
    expect(await waiting()).toEqual([])
    // Allowed is not on: nothing leaves before an owner or admin has chosen what stays out.
    expect((await get(plain, fresh.id)).on).toBe(false)
    expect(await outcome(start(fresh.id))).toBe('outside_off')
    await update(fresh.owner, fresh.id, { on: true })
    expect((await get(plain, fresh.id)).on).toBe(true)
    expect(await auditActions(fresh.id)).toEqual(
      expect.arrayContaining(['kb.outside_requested', 'kb.outside_allowed'])
    )
    const [logged] = await sql<{ n: string }>(
      `select count(*) as n from public.octotek_admin_audit
        where action = 'org.outside_access' and detail like '%' || $1 || '%'`,
      [fresh.slug]
    )
    expect(Number(logged.n)).toBe(1)
  })

  it('needs a real staff member, and lets staff decline a request', async () => {
    const fresh = await makeCompany()
    expect(
      await outcome(
        rpc('service', 'octotek_staff_outside_set', {
          p_staff_user: fresh.owner.id,
          p_staff_email: fresh.owner.email,
          p_org: fresh.id,
          p_on: true
        })
      )
    ).toBe('forbidden')
    expect(
      await outcome(
        rpc(fresh.owner, 'octotek_staff_outside_set', {
          ...fresh.staff,
          p_org: fresh.id,
          p_on: true
        })
      )
    ).toBe('pg:42501')
    await rpc(fresh.owner, 'octotek_kb_outside_ask', { p_org: fresh.id })
    expect(await staffSet(fresh, null)).toMatchObject({ staffOn: false, requestedAt: null })
    expect(await auditActions(fresh.id)).toContain('kb.outside_declined')
    // Closing it on an old page does not take away what a colleague has allowed since.
    await staffSet(fresh, true)
    expect(await staffSet(fresh, null)).toMatchObject({ staffOn: true })
  })
})

describe('connecting', () => {
  beforeAll(() => openUp(org))

  it('needs the yes of an active member, and hides the name from strangers', async () => {
    const signIn = await start(org.id)
    const page = (who: Who) => rpc(who, 'octotek_kb_outside_sign_in', { p_sign_in: signIn })
    const stranger = await makePerson()
    expect(await page(stranger)).toMatchObject({ refusal: 'org_not_found', orgName: null })
    expect(await outcome(approve(stranger, signIn, 'x'))).toBe('org_not_found')
    expect(await page(guest)).toMatchObject({ refusal: 'forbidden' })
    expect(await outcome(approve(guest, signIn, 'x'))).toBe('forbidden')
    expect(await page(member)).toMatchObject({ refusal: null, orgName: org.name, app: 'claude' })
  })

  it('gives one connection for one code, to the browser that has it', async () => {
    const signIn = await start(org.id)
    expect(await outcome(finish(signIn, 'code'))).toBe('sign_in_not_found')
    await approve(member, signIn, 'code')
    expect(await outcome(approve(other, signIn, 'mine'))).toBe('sign_in_not_found')
    expect(await outcome(finish(signIn, 'wrong'))).toBe('sign_in_not_found')
    const made = await finish(signIn, 'code')
    expect(made).toMatchObject({ orgId: org.id, userId: member.id })
    expect(await outcome(finish(signIn, 'code'))).toBe('sign_in_not_found')
    expect(await check(made)).toBe('ok')
  })

  it('refuses a sign-in that took too long', async () => {
    const signIn = await start(org.id)
    await sql(
      `update octotek_kb_private.outside_sign_ins set created_at = now() - interval '11 minutes' where id = $1`,
      [signIn]
    )
    expect(await outcome(approve(member, signIn, 'code'))).toBe('sign_in_not_found')
  })

  it('refuses an app on a computer until the organization allows it, and ends it after', async () => {
    const signIn = await start(org.id, 'local')
    expect(await outcome(approve(member, signIn, 'code'))).toBe('app_not_allowed')
    await update(admin, org.id, { local: true })
    const local = await connect(member, org.id, 'local')
    const claude = await connect(member, org.id)
    expect(await check(local)).toBe('ok')
    await update(admin, org.id, { local: false })
    expect(await check(local)).toBe('connection_ended')
    expect(await check(claude)).toBe('ok')
  })

  it('replaces the last connection of the same app by the same person', async () => {
    const first = await connect(member, org.id)
    const theirs = await connect(other, org.id)
    const second = await connect(member, org.id)
    expect(await check(first)).toBe('connection_ended')
    expect(await check(second)).toBe('ok')
    expect(await check(theirs)).toBe('ok')
  })
})

describe('reading through a connection', () => {
  it('finds and opens only what the person may open', async () => {
    const mine = await connect(member, org.id)
    const owners = await connect(org.owner, org.id)
    expect(await find(mine, 'zebra', 3)).toEqual(['holiday.txt'])
    expect((await find(owners, 'zebra', 3)).sort()).toEqual(['bands.txt', 'holiday.txt'])
    expect(await outcome(read(mine, closedFile))).toBe('item_not_found')
    expect((await read(owners, closedFile)).passages).toHaveLength(1)
    // An admin may look into any folder in Pintella, but only as recorded oversight.
    expect(await outcome(read(await connect(admin, org.id), closedFile))).toBe('item_not_found')
  })

  it('follows a change of access at once', async () => {
    const mine = await connect(other, org.id)
    await share(org.owner, org.id, closed.id, other, 'viewer')
    expect(await outcome(read(mine, closedFile))).toBe('ok')
    await unshare(org.owner, org.id, closed.id, other)
    expect(await outcome(read(mine, closedFile))).toBe('item_not_found')
  })

  it('reads a long file in parts', async () => {
    const mine = await connect(member, org.id)
    const first = await read(mine, openFile, 0, 2)
    expect(first.passages.map((p: { content: string }) => p.content)).toEqual([
      'Zebra holiday rules',
      'Second part'
    ])
    expect(first).toMatchObject({ title: 'holiday.txt', path: ['Handbook'], next: 2 })
    expect(await read(mine, openFile, first.next, 2)).toMatchObject({
      passages: [{ content: 'Third part' }],
      next: null
    })
  })

  it('leaves out kept-out departments, whatever is inside and however it is shared', async () => {
    const secret = await department(org.owner, org.id, 'Deals')
    const inner = await folder(org.owner, org.id, secret.id, 'Inner')
    await rpc(org.owner, 'octotek_kb_access_restrict', { p_org: org.id, p_item: inner.id })
    await share(org.owner, org.id, inner.id, member, 'viewer')
    const deal = (
      await file(org.owner, org.id, inner.id, 'giraffe.txt', [{ content: 'Giraffe deal', axis: 7 }])
    ).item.id
    const mine = await connect(member, org.id)
    expect(await find(mine, 'giraffe', 7)).toEqual(['giraffe.txt'])
    const after = await update(admin, org.id, { keepOut: [secret.id] })
    expect(after.departments!.filter((d) => d.keptOut).map((d) => d.name)).toEqual(['Deals'])
    expect(await find(mine, 'giraffe', 7)).toEqual([])
    expect(await outcome(read(mine, deal))).toBe('item_not_found')
    // Nothing changes inside Pintella.
    expect((await search(member, org.id, 'giraffe', 7)).map((hit) => hit.title)).toEqual([
      'giraffe.txt'
    ])
    // Moved out of the department, it is covered no longer; moved back in, it is at once.
    await rpc(org.owner, 'octotek_kb_item_move', {
      p_org: org.id,
      p_item: inner.id,
      p_new_parent: open.id
    })
    expect(await outcome(read(mine, deal))).toBe('ok')
    await update(admin, org.id, { letIn: [secret.id] })
  })

  it('still leaves them out if the search of 0007 comes back', async () => {
    const [kept] = await sql<{ code: string }>(
      `select pg_get_functiondef('public.octotek_kb_search'::regproc) as code`
    )
    const mine = await connect(member, org.id)
    await update(admin, org.id, { keepOut: [open.id] })
    try {
      const old = kept.code.replaceAll('and c.item_id not in (select unnest(v_hidden))', '')
      expect(old).not.toBe(kept.code)
      await as('owner', (query) => query(old))
      expect(await find(mine, 'zebra', 3)).toEqual([])
    } finally {
      await as('owner', (query) => query(kept.code))
      await update(admin, org.id, { letIn: [open.id] })
    }
  })

  it('records the connection, and nobody can pretend to be one', async () => {
    const mine = await connect(member, org.id)
    await find(mine, 'zebra', 3)
    const rows = await sql<{ via: string; user_id: string; item_ids: string[] }>(
      `select via, user_id, item_ids from public.octotek_kb_retrievals where connection_id = $1`,
      [mine.connectionId]
    )
    expect(rows).toEqual([{ via: 'mcp', user_id: member.id, item_ids: [openFile] }])
    expect(
      (await get(admin, org.id)).connections.find((c) => c.id === mine.connectionId)
    ).toMatchObject({ requests: 1, email: member.email })
    await rpc(member, 'octotek_kb_search', { p_org: org.id, p_query: 'zebra', p_via: 'mcp' })
    const [last] = await sql<{ via: string; connection_id: string | null }>(
      `select via, connection_id from public.octotek_kb_retrievals
        where user_id = $1 order by at desc limit 1`,
      [member.id]
    )
    expect(last).toEqual({ via: 'app', connection_id: null })
  })

  it('has its own limits per person, apart from those in Pintella', async () => {
    const busy = await join(org, 'member')
    const mine = await connect(busy, org.id)
    const fill = (count: number, items: string, at: string, kind = 'read') =>
      sql(
        `insert into public.octotek_kb_retrievals (org_id, user_id, via, kind, item_ids, connection_id, at)
         select $1, $2, 'mcp', '${kind}', ${items}, $3, ${at} from generate_series(1, $4::int)`,
        [org.id, busy.id, mine.connectionId, count]
      )
    await fill(60, `'{}'`, 'now()')
    expect(await outcome(find(mine, 'zebra'))).toBe('rate_limited')
    expect(await outcome(search(busy, org.id, 'zebra'))).toBe('ok')
    await sql(
      `update public.octotek_kb_retrievals set at = now() - interval '2 minutes'
                where connection_id = $1`,
      [mine.connectionId]
    )
    expect(await outcome(find(mine, 'zebra'))).toBe('ok')
    await fill(500, 'array[gen_random_uuid()]', `now() - interval '2 hours'`)
    // Connecting again does not start the day over.
    const again = await connect(busy, org.id)
    expect(await outcome(read(again, openFile))).toBe('daily_limit')
    expect(await outcome(find(again, 'zebra'))).toBe('ok')
    await fill(1000, 'array[gen_random_uuid()]', `now() - interval '2 hours'`, 'search')
    expect(await outcome(find(again, 'zebra'))).toBe('daily_limit')
  })
})

describe('ending', () => {
  const end = (who: Who, c: Connected) =>
    rpc<Outside>(who, 'octotek_kb_outside_disconnect', {
      p_org: org.id,
      p_connection: c.connectionId
    })
  const allow = (who: Who, person: Person) =>
    rpc<Outside>(who, 'octotek_kb_outside_unblock', { p_org: org.id, p_user: person.id })

  it('lets people end their own connections and owners and admins end any', async () => {
    const mine = await connect(member, org.id)
    const theirs = await connect(other, org.id)
    const seen = (await get(member, org.id)).connections
    expect(seen.every((c) => c.email === member.email)).toBe(true)
    expect((await get(member, org.id)).departments).toBeNull()
    expect(await outcome(end(member, theirs))).toBe('connection_not_found')
    expect(await check(theirs)).toBe('ok')
    await end(member, mine)
    expect(await check(mine)).toBe('connection_ended')
    await end(admin, theirs)
    expect(await check(theirs)).toBe('connection_ended')
    expect(await outcome(update(member, org.id))).toBe('forbidden')
    await allow(admin, other)
  })

  it('keeps someone an admin disconnected from connecting again until it is allowed', async () => {
    const person = await join(org, 'member')
    await update(admin, org.id, { local: true })
    const [claude, local] = [await connect(person, org.id), await connect(person, org.id, 'local')]
    const early = await start(org.id)
    await approve(person, early, 'code')
    const after = await end(admin, claude)
    expect(after.blockedPeople).toMatchObject([{ userId: person.id, blockedBy: admin.email }])
    expect(await check(local)).toBe('connection_ended')
    // Not with a yes from before, and not with a new one.
    expect(await outcome(finish(early, 'code'))).toBe('sign_in_not_found')
    expect(await outcome(connect(person, org.id))).toBe('outside_blocked')
    const signIn = await start(org.id)
    expect(await rpc(person, 'octotek_kb_outside_sign_in', { p_sign_in: signIn })).toMatchObject({
      refusal: 'outside_blocked',
      orgName: org.name
    })
    expect(await get(person, org.id)).toMatchObject({ blocked: true, blockedPeople: null })
    expect(await outcome(allow(person, person))).toBe('forbidden')
    expect(await outcome(search(person, org.id, 'zebra'))).toBe('ok')
    expect((await allow(org.owner, person)).blockedPeople).toEqual([])
    expect(await outcome(connect(person, org.id))).toBe('ok')
    expect(await auditActions(org.id)).toContain('kb.outside_unblocked')
    await update(admin, org.id, { local: false })
  })

  it('still blocks when the app connected again after the page was opened', async () => {
    const person = await join(org, 'member')
    const shown = await connect(person, org.id)
    const again = await connect(person, org.id)
    expect(await outcome(end(person, shown))).toBe('connection_not_found')
    const after = await end(admin, shown)
    expect(after.blockedPeople).toMatchObject([{ userId: person.id }])
    expect(await check(again)).toBe('connection_ended')
    // Ended for good, so an old page cannot undo a later yes.
    await allow(admin, person)
    await connect(person, org.id)
    for (const old of [shown, again]) {
      expect(await outcome(end(admin, old))).toBe('connection_not_found')
    }
  })

  it('does not block yourself or an owner, and an admin cannot lift their own block', async () => {
    const mine = await connect(admin, org.id)
    const owners = await connect(org.owner, org.id)
    const seen = (await get(admin, org.id)).connections
    expect(seen.find((c) => c.id === mine.connectionId)?.blocks).toBe(false)
    expect(seen.find((c) => c.id === owners.connectionId)?.blocks).toBe(false)
    expect((await end(admin, mine)).blockedPeople).toEqual([])
    expect((await end(admin, owners)).blockedPeople).toEqual([])
    await end(org.owner, await connect(admin, org.id))
    expect(await outcome(allow(admin, admin))).toBe('forbidden')
    await allow(org.owner, admin)
    expect(await outcome(connect(admin, org.id))).toBe('ok')
  })

  it('forgets a yes given before it was switched off', async () => {
    const signIn = await start(org.id)
    await approve(member, signIn, 'code')
    await update(admin, org.id, { on: false })
    await update(admin, org.id, { on: true })
    expect(await outcome(finish(signIn, 'code'))).toBe('sign_in_not_found')
  })

  it('works while apps are searching and connecting', async () => {
    const people = await Promise.all([1, 2, 3].map(() => join(org, 'member')))
    let ended = 0
    for (let round = 0; round < 4; round++) {
      const live = await Promise.all(people.map((person) => connect(person, org.id)))
      const signIn = await start(org.id)
      await approve(member, signIn, 'code')
      const all = await Promise.all([
        ...live.flatMap((c) => [1, 2, 3].map(() => outcome(find(c, 'zebra', 3)))),
        outcome(finish(signIn, 'code')),
        outcome(update(admin, org.id, { on: false }))
      ])
      expect(all.at(-1)).toBe('ok')
      expect(all.filter((one) => one.startsWith('pg:'))).toEqual([])
      ended += (await Promise.all(live.map((c) => check(c)))).filter(
        (one) => one === 'connection_ended'
      ).length
      expect((await get(admin, org.id)).connections).toEqual([])
      await update(admin, org.id, { on: true })
    }
    expect(ended).toBe(12)
  })

  it('lets the organization be changed while an app has requests waiting', async () => {
    const mine = await connect(member, org.id)
    const waiting: Promise<string>[] = []
    await as('service', async (query) => {
      await query('reset role')
      await query('select octotek_kb_private.outside_turn($1, $2)', [org.id, member.id])
      for (let i = 0; i < 3; i++) waiting.push(outcome(find(mine, 'zebra', 3)))
      await new Promise((done) => setTimeout(done, 300))
      // Without a limit, a failure here would hold everything up for good.
      const late = new Promise((done) => setTimeout(done, 3000, 'too late'))
      expect(await Promise.race([outcome(update(admin, org.id, { on: false })), late])).toBe('ok')
    })
    expect(await Promise.all(waiting)).toEqual(Array(3).fill('connection_ended'))
    await update(admin, org.id, { on: true })
  })

  it('does not take a yes from someone who is being disconnected', async () => {
    const person = await join(org, 'member')
    const signIn = await start(org.id)
    let said: Promise<string> | undefined
    await as('service', async (query) => {
      await query('reset role')
      await query('select 1 from public.octotek_orgs where id = $1 for update', [org.id])
      await query(
        'insert into octotek_kb_private.outside_blocked (org_id, user_id) values ($1, $2)',
        [org.id, person.id]
      )
      said = outcome(approve(person, signIn, 'code'))
      await new Promise((done) => setTimeout(done, 300))
    })
    expect(await said).toBe('outside_blocked')
  })

  it('starts sign-ins and clears old ones while it is being switched off', async () => {
    for (let round = 0; round < 6; round++) {
      await as('service', async (query) => {
        await query('reset role')
        await query(
          `insert into octotek_kb_private.outside_sign_ins (org_id, app, client_name, return_host, created_at)
           select $1, 'claude', 'Old', 'claude.ai', now() - interval '2 days' from generate_series(1, 20)`,
          [org.id]
        )
      })
      const all = await Promise.all([
        ...[1, 2, 3, 4].map(() => outcome(start(org.id))),
        outcome(update(admin, org.id, { on: false }))
      ])
      expect(all.filter((one) => one !== 'ok' && one !== 'outside_off')).toEqual([])
      expect(all.at(-1)).toBe('ok')
      await update(admin, org.id, { on: true })
    }
  })

  it('waits for a search that is under way instead of failing', async () => {
    const mine = await connect(member, org.id)
    let off: Promise<string> | undefined
    await as('service', async (query) => {
      await query('select public.octotek_kb_worker_outside_check($1, $2)', [
        mine.connectionId,
        org.id
      ])
      // Up to the point where a search holds its connection and has yet to log itself.
      await query('reset role')
      await query('select octotek_kb_private.outside_begin($1, $2)', [mine.connectionId, org.id])
      off = outcome(update(admin, org.id, { on: false }))
      await new Promise((done) => setTimeout(done, 300))
      await query(
        `select octotek_kb_private.log_retrieval($1, $2, 'mcp', 'search', '{}'::uuid[])`,
        [org.id, member.id]
      )
    })
    expect(await off).toBe('ok')
    expect(await check(mine)).toBe('connection_ended')
    await update(admin, org.id, { on: true })
  })

  it('sends only what changed, and says which departments in the audit log', async () => {
    const team = await makeCompany()
    const [a, b] = [
      await department(team.owner, team.id, 'Alpha'),
      await department(team.owner, team.id, 'Beta')
    ]
    await openUp(team)
    await update(team.owner, team.id, { keepOut: [a.id] })
    // A page opened before that saves its own change, and Alpha stays out.
    const later = await update(team.owner, team.id, { keepOut: [b.id] })
    expect(later.departments!.map((d) => d.keptOut)).toEqual([true, true])
    await update(team.owner, team.id, { on: false })
    expect((await update(team.owner, team.id, { letIn: [a.id] })).orgOn).toBe(false)
    const [last] = await sql<{ after: unknown }>(
      `select after from public.octotek_org_audit where org_id = $1 order by id desc limit 1`,
      [team.id]
    )
    expect(last.after).toMatchObject({ keptOut: [], letIn: ['Alpha'], on: false })
  })

  it('ends everything for good when either side switches off', async () => {
    const first = await connect(member, org.id)
    await update(org.owner, org.id, { on: false })
    expect(await check(first)).toBe('connection_ended')
    expect(await outcome(start(org.id))).toBe('outside_off')
    await update(org.owner, org.id, { on: true })
    expect(await check(first)).toBe('connection_ended')
    const second = await connect(member, org.id)
    await staffSet(org, false)
    expect(await check(second)).toBe('connection_ended')
    await staffSet(org, true)
    expect((await get(org.owner, org.id)).orgOn).toBe(false)
    await update(org.owner, org.id, { on: true })
    expect(await check(second)).toBe('connection_ended')
  })

  it('ends with the membership and does not come back with it', async () => {
    const person = await join(org, 'member')
    const mine = await connect(person, org.id)
    const status = (value: string) =>
      rpc(org.owner, 'octotek_org_member_set_status', {
        p_org: org.id,
        p_user: person.id,
        p_status: value
      })
    await status('suspended')
    expect(await check(mine)).toBe('connection_ended')
    await status('active')
    expect(await check(mine)).toBe('connection_ended')
    const next = await connect(person, org.id)
    await status('removed')
    const back = await invite(org, org.owner, person.email, 'member')
    await rpc(person, 'octotek_org_invite_accept', { p_token_hash: back.hash })
    expect(await check(next)).toBe('connection_ended')
  })

  it('stops while the organization is suspended', async () => {
    const mine = await connect(member, org.id)
    const status = (value: string) =>
      rpc('service', 'octotek_staff_org_set_status', {
        ...org.staff,
        p_org: org.id,
        p_status: value
      })
    await status('suspended')
    // Paused, not ended: the app must not throw its ticket away.
    expect(await check(mine)).toBe('org_suspended')
    expect(await outcome(find(mine, 'zebra'))).toBe('org_suspended')
    expect(await get(admin, org.id)).toMatchObject({ on: false, suspended: true })
    await status('active')
    expect(await check(mine)).toBe('ok')
  })

  it('ends after 30 unused days or 90 days in all', async () => {
    const mine = await connect(member, org.id)
    const age = (created: number, used: number | null) =>
      sql(
        `update octotek_kb_private.outside_connections
            set created_at = now() - make_interval(days => $2),
                last_used_at = now() - make_interval(days => $3) where id = $1`,
        [mine.connectionId, created, used]
      )
    await age(29, null)
    expect(await check(mine)).toBe('ok')
    await age(31, null)
    expect(await check(mine)).toBe('connection_ended')
    await age(89, 1)
    expect(await check(mine)).toBe('ok')
    await age(91, 0)
    expect(await check(mine)).toBe('connection_ended')
  })
})

describe('other organizations', () => {
  it('cannot be reached with a connection, a department or an id of this one', async () => {
    const theirs = await makeCompany()
    await openUp(theirs)
    const mine = await connect(member, org.id)
    expect(await check(mine, theirs.id)).toBe('connection_ended')
    expect(await outcome(find({ ...mine, orgId: theirs.id }, 'zebra'))).toBe('connection_ended')
    expect(await outcome(update(theirs.owner, theirs.id, { keepOut: [open.id] }))).toBe(
      'item_not_found'
    )
    expect(await outcome(get(theirs.owner, org.id))).toBe('org_not_found')
    expect(
      await outcome(
        rpc(theirs.owner, 'octotek_kb_outside_disconnect', {
          p_org: theirs.id,
          p_connection: mine.connectionId
        })
      )
    ).toBe('connection_not_found')
    expect(await check(mine)).toBe('ok')
    expect(await check({ ...mine, connectionId: randomUUID() })).toBe('connection_ended')
  })

  it('leaves the service functions to the service', async () => {
    const mine = await connect(member, org.id)
    expect(
      await outcome(
        rpc(member, 'octotek_kb_worker_outside_search', {
          p_connection: mine.connectionId,
          p_org: org.id,
          p_query: 'zebra'
        })
      )
    ).toBe('pg:42501')
    expect(
      await outcome(
        as('service', (query) => query('select * from octotek_kb_private.outside_connections'))
      )
    ).toBe('pg:42501')
  })
})
