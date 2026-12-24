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
  type Person
} from './helpers'
import {
  department,
  file,
  folder,
  group,
  search,
  share,
  shareGroup,
  unshare,
  type Group,
  type Item,
  type Uploaded
} from './kb-helpers'

afterAll(closePool)

let organization: Organization
let org: string
let owner: Person
let admin: Person
let member: Person
let other: Person
let guest: Person

beforeAll(async () => {
  organization = await makeCompany(30)
  org = organization.id
  owner = organization.owner
  admin = await join(organization, 'admin')
  member = await join(organization, 'member')
  other = await join(organization, 'member')
  guest = await join(organization, 'guest')
})

const titles = async (who: Person, query: string, axis?: number, inOrg = org) =>
  (await search(who, inOrg, query, axis, 30)).map((hit) => hit.title).sort()

/** What a person can read straight from the passages table, past every function. */
const rawPassages = async (who: Person, inOrg = org) =>
  (
    await as(who, (query) =>
      query<{ item_id: string }>('select item_id from public.octotek_kb_chunks where org_id = $1', [
        inOrg
      ])
    )
  ).map((row) => row.item_id)

const groupCall = (who: Person, name: string, args: Record<string, unknown>) =>
  rpc(who, `octotek_org_group_${name}`, { p_org: org, ...args })

/** A department only its creator can see, with one folder and one file in it. */
async function closedFolder(name: string, axis: number): Promise<{ sub: Item; doc: Uploaded }> {
  const dept = await department(owner, org, name, false)
  const sub = await folder(owner, org, dept.id, 'Files')
  const doc = await file(owner, org, sub.id, `${name.toLowerCase()}.txt`, [
    { content: `Notes kept for ${name}`, axis }
  ])
  return { sub, doc }
}

describe('managing groups', () => {
  it('lets owners and admins manage groups, with one audit row per change', async () => {
    const before = (await auditActions(org)).length
    const made: Group = await groupCall(admin, 'create', {
      p_name: '  Field   team ',
      p_description: 'People in the field'
    })
    expect(made).toMatchObject({
      name: 'Field team',
      description: 'People in the field',
      memberCount: 0,
      mine: false,
      members: []
    })
    const added = await groupCall(owner, 'members_add', {
      p_group: made.id,
      p_users: [member.id, guest.id, member.id]
    })
    expect(added.added).toBe(2)
    expect(added.memberCount).toBe(2)
    expect(added.members.map((entry: { userId: string }) => entry.userId).sort()).toEqual(
      [member.id, guest.id].sort()
    )
    // Adding someone who is already in changes nothing and writes nothing.
    expect(
      (await groupCall(owner, 'members_add', { p_group: made.id, p_users: [member.id] })).added
    ).toBe(0)
    const renamed = await groupCall(owner, 'update', { p_group: made.id, p_name: 'Field crew' })
    expect(renamed).toMatchObject({ name: 'Field crew', description: 'People in the field' })
    const removed = await groupCall(admin, 'members_remove', {
      p_group: made.id,
      p_users: [guest.id, other.id]
    })
    expect(removed.removed).toBe(1)
    expect(await groupCall(owner, 'delete', { p_group: made.id })).toEqual({
      deleted: true,
      grantsRemoved: 0
    })
    expect((await auditActions(org)).slice(before)).toEqual([
      'group.created',
      'group.members_added',
      'group.updated',
      'group.members_removed',
      'group.deleted'
    ])
  })

  it('refuses members and guests, bad input, taken names and people outside the organization', async () => {
    const made = await group(owner, org, 'Refusals')
    for (const who of [member, guest]) {
      expect(await outcome(groupCall(who, 'create', { p_name: 'Mine' }))).toBe('forbidden')
      expect(await outcome(groupCall(who, 'update', { p_group: made.id, p_name: 'X' }))).toBe(
        'forbidden'
      )
      expect(await outcome(groupCall(who, 'delete', { p_group: made.id }))).toBe('forbidden')
      expect(
        await outcome(groupCall(who, 'members_add', { p_group: made.id, p_users: [who.id] }))
      ).toBe('forbidden')
      expect(
        await outcome(groupCall(who, 'members_remove', { p_group: made.id, p_users: [who.id] }))
      ).toBe('forbidden')
    }
    expect(await outcome(groupCall(owner, 'create', { p_name: 'refusals' }))).toBe('name_taken')
    for (const name of ['', '   ', 'x'.repeat(81), 'hidden\u202ename', null]) {
      expect(await outcome(groupCall(owner, 'create', { p_name: name })), String(name)).toBe(
        'invalid_request'
      )
    }
    expect(
      await outcome(groupCall(owner, 'create', { p_name: 'Long', p_description: 'd'.repeat(301) }))
    ).toBe('invalid_request')
    const nowhere = '11111111-1111-4111-8111-111111111111'
    expect(await outcome(groupCall(owner, 'update', { p_group: nowhere, p_name: 'X' }))).toBe(
      'group_not_found'
    )
    const stranger = await makePerson('stranger')
    const invited = await makePerson('invited')
    await invite(organization, owner, invited.email, 'member')
    for (const person of [stranger, invited]) {
      expect(
        await outcome(
          groupCall(owner, 'members_add', { p_group: made.id, p_users: [member.id, person.id] })
        )
      ).toBe('member_not_found')
    }
    // One stranger in the call refuses all of it.
    expect((await groupCall(owner, 'list', {})).find((g: Group) => g.id === made.id)).toMatchObject(
      { memberCount: 0 }
    )
    for (const users of [[], null, new Array(201).fill(member.id)]) {
      expect(
        await outcome(groupCall(owner, 'members_add', { p_group: made.id, p_users: users }))
      ).toBe('invalid_request')
    }
  })

  it('shows members to owners and admins, counts to members, and guests only their own groups', async () => {
    const mine = await group(owner, org, 'Guest and member', [member, guest])
    const theirs = await group(owner, org, 'Without them', [other])
    const find = async (who: Person, id: string): Promise<Group | undefined> =>
      (await groupCall(who, 'list', {})).find((g: Group) => g.id === id)
    expect((await find(admin, mine.id))?.members?.length).toBe(2)
    expect(await find(member, mine.id)).toMatchObject({ memberCount: 2, mine: true, members: null })
    expect(await find(member, theirs.id)).toMatchObject({
      memberCount: 1,
      mine: false,
      members: null
    })
    expect(await find(guest, mine.id)).toMatchObject({ mine: true, members: null })
    expect(await find(guest, theirs.id)).toBeUndefined()

    const rows = (who: Person, table: string) =>
      as(who, (query) =>
        query<{ user_id?: string }>(`select * from public.${table} where org_id = $1`, [org])
      )
    expect((await rows(member, 'octotek_org_groups')).length).toBeGreaterThanOrEqual(2)
    expect((await rows(member, 'octotek_org_group_members')).length).toBeGreaterThanOrEqual(3)
    expect(await rows(guest, 'octotek_org_groups')).toEqual([])
    const own = await rows(guest, 'octotek_org_group_members')
    expect(own.length).toBeGreaterThan(0)
    expect(own.every((row) => row.user_id === guest.id)).toBe(true)
  })

  it('caps an organization at 200 groups and a group at 1,000 members', async () => {
    const small = await makeCompany(5)
    await sql(
      `insert into public.octotek_org_groups (org_id, name)
         select $1, 'Group ' || n from generate_series(1, 200) n`,
      [small.id]
    )
    expect(
      await outcome(
        rpc(small.owner, 'octotek_org_group_create', { p_org: small.id, p_name: 'One more' })
      )
    ).toBe('limit_reached')

    const full = await group(owner, org, 'Full house')
    // 999 stand-in rows: the cap counts rows, and the foreign keys are checked on real calls.
    await as('superuser', async (query) => {
      await query('set local session_replication_role = replica')
      await query(
        `insert into public.octotek_org_group_members (org_id, group_id, user_id)
           select $1, $2, gen_random_uuid() from generate_series(1, 999)`,
        [org, full.id]
      )
    })
    expect(
      await outcome(
        groupCall(owner, 'members_add', { p_group: full.id, p_users: [member.id, other.id] })
      )
    ).toBe('limit_reached')
    expect(
      (await groupCall(owner, 'members_add', { p_group: full.id, p_users: [member.id] })).added
    ).toBe(1)
    await as('superuser', async (query) => {
      await query('set local session_replication_role = replica')
      await query('delete from public.octotek_org_group_members where group_id = $1', [full.id])
    })
  })

  it('has no groups in a Personal organization', async () => {
    const solo = await makePerson('solo')
    await rpc(solo, 'octotek_my_orgs')
    expect(await outcome(rpc(solo, 'octotek_org_group_list', { p_org: solo.id }))).toBe(
      'personal_org'
    )
    expect(
      await outcome(rpc(solo, 'octotek_org_group_create', { p_org: solo.id, p_name: 'Just me' }))
    ).toBe('personal_org')
  })
})

describe('groups on knowledge access lists', () => {
  it('gives a group exactly the access granted to it, to members and guests alike', async () => {
    const { sub, doc } = await closedFolder('Harbor', 40)
    const crew = await group(owner, org, 'Harbor crew', [member, guest])
    for (const who of [member, other, guest, admin]) {
      expect(await titles(who, 'harbor', 40)).toEqual([])
    }
    const shared = await shareGroup(owner, org, sub.id, crew.id, 'viewer')
    expect(
      shared.entries.find((entry: { principalType: string }) => entry.principalType === 'group')
    ).toMatchObject({
      principalType: 'group',
      principalId: crew.id,
      name: 'Harbor crew',
      memberCount: 2,
      level: 'viewer',
      inherited: false
    })
    for (const who of [member, guest]) {
      expect(await titles(who, 'harbor', 40)).toEqual(['harbor.txt'])
      expect(await rawPassages(who)).toContain(doc.item.id)
      expect((await rpc(who, 'octotek_kb_item_get', { p_org: org, p_item: sub.id })).level).toBe(
        'viewer'
      )
      // Viewer through the group, and no more than that.
      expect(
        await outcome(
          rpc(who, 'octotek_kb_folder_create', { p_org: org, p_parent: sub.id, p_name: 'X' })
        )
      ).toBe('forbidden')
    }
    for (const who of [other, admin]) {
      expect(await titles(who, 'harbor', 40)).toEqual([])
      expect(await rawPassages(who)).not.toContain(doc.item.id)
    }
    // A higher level on the group lifts its members, guests included.
    await shareGroup(owner, org, sub.id, crew.id, 'editor')
    expect(await outcome(folder(guest, org, sub.id, 'By a guest'))).toBe('ok')
  })

  it('does not make a guest in a group part of "everyone"', async () => {
    const open = await department(owner, org, 'Town hall')
    const openDoc = await file(owner, org, open.id, 'townhall.txt', [
      { content: 'Town hall notes about the osprey', axis: 41 }
    ])
    await group(owner, org, 'Guests welcome', [guest])
    expect(await titles(member, 'osprey', 41)).toEqual(['townhall.txt'])
    expect(await titles(guest, 'osprey', 41)).toEqual([])
    expect(await rawPassages(guest)).not.toContain(openDoc.item.id)
  })

  it('takes access away on the next request after leaving the group', async () => {
    const { sub, doc } = await closedFolder('Lagoon', 42)
    const crew = await group(owner, org, 'Lagoon crew', [member, other])
    await shareGroup(owner, org, sub.id, crew.id, 'viewer')
    expect(await titles(member, 'lagoon', 42)).toEqual(['lagoon.txt'])
    await groupCall(owner, 'members_remove', { p_group: crew.id, p_users: [member.id] })
    expect(await titles(member, 'lagoon', 42)).toEqual([])
    expect(await rawPassages(member)).not.toContain(doc.item.id)
    expect(
      await outcome(rpc(member, 'octotek_kb_file_get', { p_org: org, p_item: doc.item.id }))
    ).toBe('item_not_found')
    expect(await titles(other, 'lagoon', 42)).toEqual(['lagoon.txt'])
  })

  it('removes group memberships when someone is removed or suspended, and does not restore them', async () => {
    for (const status of ['removed', 'suspended']) {
      const leaver = await join(organization, 'member')
      const { sub, doc } = await closedFolder(`Marsh ${status}`, 43)
      const crew = await group(owner, org, `Marsh crew ${status}`, [leaver])
      await shareGroup(owner, org, sub.id, crew.id, 'viewer')
      expect(await titles(leaver, 'marsh')).toEqual([doc.item.name])
      await rpc(owner, 'octotek_org_member_set_status', {
        p_org: org,
        p_user: leaver.id,
        p_status: status
      })
      expect(
        await sql('select 1 from public.octotek_org_group_members where user_id = $1', [leaver.id])
      ).toEqual([])
      expect(await rawPassages(leaver)).toEqual([])
      await rpc(owner, 'octotek_org_member_set_status', {
        p_org: org,
        p_user: leaver.id,
        p_status: 'active'
      })
      expect(await titles(leaver, 'marsh')).toEqual([])
    }
  })

  it('ignores a membership row left behind for someone who is no longer active', async () => {
    const leaver = await join(organization, 'member')
    const { sub, doc } = await closedFolder('Estuary', 44)
    const crew = await group(owner, org, 'Estuary crew', [leaver])
    await shareGroup(owner, org, sub.id, crew.id, 'manager')
    // As if the trigger were missing: the status changes and the row stays.
    await as('superuser', async (query) => {
      await query(
        'alter table public.octotek_org_members disable trigger octotek_org_members_groups'
      )
      await query(
        `update public.octotek_org_members set status = 'suspended'
          where org_id = $1 and user_id = $2`,
        [org, leaver.id]
      )
      await query(
        'alter table public.octotek_org_members enable trigger octotek_org_members_groups'
      )
    })
    expect(
      await sql('select 1 from public.octotek_org_group_members where user_id = $1', [leaver.id])
    ).toHaveLength(1)
    expect(await rawPassages(leaver)).not.toContain(doc.item.id)
    const [level] = await sql<{ level: number }>(
      `select octotek_kb_private.level_on($1, $2, false, i.access_list_id) as level
         from public.octotek_kb_items i where i.id = $3`,
      [org, leaver.id, sub.id]
    )
    expect(level.level).toBe(0)
    const access = await rpc(owner, 'octotek_kb_access_get', { p_org: org, p_item: sub.id })
    expect(
      access.entries.find((entry: { principalType: string }) => entry.principalType === 'group')
        .memberCount
    ).toBe(0)
  })

  it('deletes the grants of a deleted group, and says how many', async () => {
    const first = await closedFolder('Quay', 45)
    const second = await closedFolder('Jetty', 45)
    const crew = await group(owner, org, 'Dock crew', [member])
    await shareGroup(owner, org, first.sub.id, crew.id, 'viewer')
    await shareGroup(owner, org, second.sub.id, crew.id, 'editor')
    expect(await titles(member, 'quay jetty')).toEqual(['jetty.txt', 'quay.txt'])
    expect(await groupCall(admin, 'delete', { p_group: crew.id })).toEqual({
      deleted: true,
      grantsRemoved: 2
    })
    expect(await titles(member, 'quay jetty')).toEqual([])
    expect(
      await sql('select 1 from public.octotek_kb_access_grants where principal_id = $1', [crew.id])
    ).toEqual([])
    expect(await outcome(shareGroup(owner, org, first.sub.id, crew.id, 'viewer'))).toBe(
      'group_not_found'
    )
  })

  it('never lets a group of one organization open a list of another', async () => {
    const elsewhere = await makeCompany(10)
    // Someone who belongs to both organizations, and is in a group only in this one.
    const both = await join(organization, 'member')
    const sent = await invite(elsewhere, elsewhere.owner, both.email, 'member')
    await rpc(both, 'octotek_org_invite_accept', { p_token_hash: sent.hash })
    const crew = await group(owner, org, 'Home crew', [both])

    const dept = await department(elsewhere.owner, elsewhere.id, 'Vault', false)
    const doc = await file(elsewhere.owner, elsewhere.id, dept.id, 'vault.txt', [
      { content: 'Notes kept in the vault', axis: 46 }
    ])
    expect(
      await outcome(shareGroup(elsewhere.owner, elsewhere.id, dept.id, crew.id, 'viewer'))
    ).toBe('group_not_found')
    expect(
      await outcome(
        rpc(elsewhere.owner, 'octotek_org_group_members_add', {
          p_org: elsewhere.id,
          p_group: crew.id,
          p_users: [both.id]
        })
      )
    ).toBe('group_not_found')
    // Even a grant row planted past every function gives nothing.
    await sql(
      `insert into public.octotek_kb_access_grants (org_id, list_id, principal_type, principal_id, level)
         select i.org_id, i.access_list_id, 'group', $2, 3
           from public.octotek_kb_items i where i.id = $1`,
      [dept.id, crew.id]
    )
    expect(await titles(both, 'vault', 46, elsewhere.id)).toEqual([])
    expect(await rawPassages(both, elsewhere.id)).not.toContain(doc.item.id)
    expect(
      await outcome(rpc(both, 'octotek_kb_item_get', { p_org: elsewhere.id, p_item: dept.id }))
    ).toBe('item_not_found')
  })

  it('returns every passage a group makes visible, and none of the others', async () => {
    const dept = await department(owner, org, 'Archive', false)
    const crew = await group(owner, org, 'Archivists', [other])
    const visible: string[] = []
    for (let n = 0; n < 6; n++) {
      const box = await folder(owner, org, dept.id, `Box ${n}`)
      await rpc(owner, 'octotek_kb_access_restrict', { p_org: org, p_item: box.id })
      const doc = await file(owner, org, box.id, `box-${n}.txt`, [
        { content: `Box ${n} holds the kestrel ledger`, axis: 47 }
      ])
      if (n % 2 === 0) {
        await shareGroup(owner, org, box.id, crew.id, 'viewer')
        visible.push(doc.item.name)
      }
    }
    // Three visible, three returned: nothing hidden pushes a visible passage out.
    expect(await titles(other, 'kestrel', 47)).toEqual(visible.sort())
    expect((await search(other, org, 'kestrel ledger')).map((hit) => hit.title).sort()).toEqual(
      visible.sort()
    )
    expect(await titles(member, 'kestrel', 47)).toEqual([])
  })

  it('shows a group in the move preview and keeps the last-Manager rule on people', async () => {
    const from = await department(owner, org, 'Drafts', false)
    const to = await department(owner, org, 'Published', false)
    const crew = await group(owner, org, 'Readers', [member])
    await shareGroup(owner, org, to.id, crew.id, 'viewer')
    const moving = await folder(owner, org, from.id, 'Report')
    const preview = await rpc(owner, 'octotek_kb_item_move', {
      p_org: org,
      p_item: moving.id,
      p_new_parent: to.id,
      p_dry_run: true
    })
    expect(preview.accessChanges).toBe(true)
    const groups = (entries: Array<{ principalType: string; name: string; memberCount: number }>) =>
      entries
        .filter((entry) => entry.principalType === 'group')
        .map((entry) => [entry.name, entry.memberCount])
    expect(groups(preview.before)).toEqual([])
    expect(groups(preview.after)).toEqual([['Readers', 1]])

    // A group as Manager does not let the last person who is Manager be removed.
    await shareGroup(owner, org, to.id, crew.id, 'manager')
    expect(await outcome(unshare(owner, org, to.id, owner))).toBe('last_manager')
    await share(owner, org, to.id, admin, 'manager')
    expect(await outcome(unshare(owner, org, to.id, owner))).toBe('ok')
    expect(
      await outcome(
        rpc(admin, 'octotek_kb_access_unshare', {
          p_org: org,
          p_item: to.id,
          p_principal_type: 'group',
          p_principal_id: crew.id
        })
      )
    ).toBe('ok')
  })

  it('goes back to inherited when the last share is removed, by hand or with a deleted group', async () => {
    const dept = await department(owner, org, 'Harbor wall', false)
    const sub = await folder(owner, org, dept.id, 'Files')
    const doc = await file(owner, org, sub.id, 'seawall.txt', [
      { content: 'Seawall notes', axis: 47 }
    ])
    const mode = async (id: string) =>
      (await rpc<Item>(owner, 'octotek_kb_item_get', { p_org: org, p_item: id })).access
    const own = async (id: string) =>
      (
        await sql<{ has_own_list: boolean; same: boolean }>(
          `select i.has_own_list, i.access_list_id = p.access_list_id as same
             from public.octotek_kb_items i
             join public.octotek_kb_items p on p.id = i.parent_id where i.id = $1`,
          [id]
        )
      )[0]

    await share(owner, org, sub.id, member, 'viewer')
    await share(owner, org, sub.id, other, 'viewer')
    expect(await mode(sub.id)).toBe('shared')
    // Still one entry left: it stays shared.
    expect((await unshare(owner, org, sub.id, other)).access).toBe('shared')
    expect(await titles(member, 'seawall')).toEqual(['seawall.txt'])
    const left = await unshare(owner, org, sub.id, member)
    expect(left.access).toBe('inherited')
    expect(left.entries.map((entry: { fromItemId: string }) => entry.fromItemId)).toEqual([dept.id])
    expect(await own(sub.id)).toEqual({ has_own_list: false, same: true })
    // The file and its passages follow the department again: the owner still finds it, nobody else.
    expect(await titles(owner, 'seawall')).toEqual(['seawall.txt'])
    expect(await titles(member, 'seawall')).toEqual([])
    expect(
      await sql(
        `select 1 from public.octotek_kb_chunks c join public.octotek_kb_items i on i.id = c.item_id
          where c.item_id = $1 and c.access_list_id <> i.access_list_id`,
        [doc.item.id]
      )
    ).toEqual([])

    // A deleted group that was the only entry does the same; a list with someone left stays.
    const crew = await group(owner, org, 'Breakwater crew', [member])
    await shareGroup(owner, org, sub.id, crew.id, 'viewer')
    await shareGroup(owner, org, doc.item.id, crew.id, 'viewer')
    await share(owner, org, doc.item.id, other, 'viewer')
    await groupCall(admin, 'delete', { p_group: crew.id })
    expect(await mode(sub.id)).toBe('inherited')
    expect(await own(sub.id)).toEqual({ has_own_list: false, same: true })
    expect(await mode(doc.item.id)).toBe('shared')
    expect(await titles(other, 'seawall')).toEqual(['seawall.txt'])

    // A restricted folder never folds: its list is the only thing that says who has access.
    await rpc(owner, 'octotek_kb_access_restrict', { p_org: org, p_item: sub.id })
    await share(owner, org, sub.id, member, 'viewer')
    expect((await unshare(owner, org, sub.id, member)).access).toBe('restricted')
  })

  it('names in a move preview only the people who really gain or lose access', async () => {
    const crew = await group(owner, org, 'Move crew', [member])
    const from = await department(owner, org, 'Move origin', false)
    const to = await department(owner, org, 'Move target', false)
    await share(owner, org, from.id, member, 'editor')
    await share(owner, org, from.id, other, 'viewer')
    await share(owner, org, from.id, guest, 'viewer')
    await shareGroup(owner, org, to.id, crew.id, 'viewer')
    await share(owner, org, to.id, admin, 'viewer')
    const moving = await folder(owner, org, from.id, 'Plan')
    const preview = await rpc(owner, 'octotek_kb_item_move', {
      p_org: org,
      p_item: moving.id,
      p_new_parent: to.id,
      p_dry_run: true
    })
    const who = (entries: Array<{ principalType: string; email: string; name: string }>) =>
      entries.map((entry) => (entry.principalType === 'group' ? entry.name : entry.email)).sort()
    // member is taken off by name but stays through the group: not a loss.
    expect(who(preview.losses)).toEqual([guest.email, other.email].sort())
    expect(who(preview.gains)).toEqual(['Move crew', admin.email].sort())

    // "Everyone" covers members, never guests.
    await share(owner, org, to.id, null, 'viewer')
    const open = await rpc(owner, 'octotek_kb_item_move', {
      p_org: org,
      p_item: moving.id,
      p_new_parent: to.id,
      p_dry_run: true
    })
    expect(who(open.losses)).toEqual([guest.email])
    // Someone who had access by name is not a gain when a group now also names them.
    const back = await folder(owner, org, to.id, 'Back')
    await rpc(owner, 'octotek_kb_access_restrict', { p_org: org, p_item: to.id })
    const reverse = await rpc(owner, 'octotek_kb_item_move', {
      p_org: org,
      p_item: back.id,
      p_new_parent: from.id,
      p_dry_run: true
    })
    expect(who(reverse.gains)).toEqual([guest.email, other.email].sort())
    expect(who(reverse.losses)).toEqual(['Move crew', admin.email].sort())
  })
})
