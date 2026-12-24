import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { closePool, makeCompany, pool, rpc, sql, type Organization } from './helpers'
import {
  beginUpload,
  children,
  department,
  file,
  folder,
  search,
  type Item,
  type Uploaded
} from './kb-helpers'

afterAll(closePool)

type Place = { company: Organization; dept: Item }

async function place(name: string): Promise<Place> {
  const company = await makeCompany(5)
  return { company, dept: await department(company.owner, company.id, name) }
}

async function queued({ company, dept }: Place, name: string): Promise<Uploaded> {
  const uploaded = await beginUpload(company.owner, company.id, { parent: dept.id }, name)
  await rpc(company.owner, 'octotek_kb_upload_complete', {
    p_org: company.id,
    p_version: uploaded.versionId
  })
  return uploaded
}

const next = () => rpc('service', 'octotek_kb_worker_next', {})
const sweep = () => rpc('service', 'octotek_kb_worker_sweep', { p_limit: 200 })
const release = (version: string, outage: boolean) =>
  rpc('service', 'octotek_kb_worker_release', { p_version: version, p_outage: outage })
const due = (version: string) =>
  sql('update public.octotek_kb_versions set retry_at = now() where id = $1', [version])
const version = async (id: string) =>
  (
    await sql<{ status: string; error_code: string | null; attempts: number }>(
      'select status, error_code, attempts from public.octotek_kb_versions where id = $1',
      [id]
    )
  )[0]

describe('taking turns', () => {
  // Nothing another test left behind may be next.
  beforeEach(() =>
    sql(`update public.octotek_kb_versions set status = 'failed', error_code = 'test'
          where status in ('queued', 'processing')`)
  )

  it('reads a small upload next, however many files another organization queued first', async () => {
    const big = await place('Archive')
    const small = await place('Notes')
    for (let index = 0; index < 8; index += 1) {
      await queued(big, `old-${index}.txt`)
    }
    expect((await next()).orgId).toBe(big.company.id)
    const one = await queued(small, 'today.txt')
    expect((await next()).versionId).toBe(one.versionId)
  })

  it('alternates between organizations, oldest upload first within each', async () => {
    const a = await place('A')
    const b = await place('B')
    const files = [
      await queued(a, 'a1.txt'),
      await queued(a, 'a2.txt'),
      await queued(b, 'b1.txt'),
      await queued(b, 'b2.txt')
    ]
    const taken: string[] = []
    for (let turn = 0; turn < 4; turn += 1) {
      const claim = await next()
      taken.push(claim.versionId)
      // Finished with at once, so only the turns decide.
      await rpc('service', 'octotek_kb_worker_fail', { p_version: claim.versionId, p_code: 'test' })
    }
    const [a1, a2, b1, b2] = files.map((entry) => entry.versionId)
    expect(taken.indexOf(a1)).toBeLessThan(taken.indexOf(a2))
    expect(taken.indexOf(b1)).toBeLessThan(taken.indexOf(b2))
    expect(taken.slice(0, 2).sort()).toEqual([a1, b1].sort())
    expect(await next()).toEqual({ claimed: false, reason: 'idle' })
  })

  it('never hands the same file to two readers at once', async () => {
    const a = await place('A')
    const b = await place('B')
    for (let index = 0; index < 3; index += 1) {
      await queued(a, `a${index}.txt`)
      await queued(b, `b${index}.txt`)
    }
    const claims = await Promise.all(Array.from({ length: 8 }, next))
    const got = claims.filter((claim) => claim.claimed)
    expect(new Set(got.map((claim) => claim.versionId)).size).toBe(6)
    expect(got).toHaveLength(6)
  })

  it('passes over a file someone else holds instead of making everybody wait', async () => {
    const a = await place('A')
    const b = await place('B')
    const held = await queued(a, 'held.txt')
    const free = await queued(b, 'free.txt')
    const holder = await pool.connect()
    try {
      await holder.query('begin')
      await holder.query('select 1 from public.octotek_kb_versions where id = $1 for update', [
        held.versionId
      ])
      expect((await next()).versionId).toBe(free.versionId)
      expect(await next()).toEqual({ claimed: false, reason: 'idle' })
      await holder.query('rollback')
      expect((await next()).versionId).toBe(held.versionId)
    } finally {
      holder.release()
    }
  })

  it('takes over a file whose reader died, and gives up on it after five', async () => {
    const { versionId } = await queued(await place('A'), 'crashes.pdf')
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      expect(await next()).toMatchObject({ claimed: true, versionId, attempt })
      expect((await next()).claimed).toBe(false)
      await sql(
        `update public.octotek_kb_versions set updated_at = now() - interval '16 minutes' where id = $1`,
        [versionId]
      )
    }
    expect((await next()).claimed).toBe(false)
    expect(await version(versionId)).toMatchObject({
      status: 'failed',
      error_code: 'too_many_attempts'
    })
  })

  it('does not count an outage as a try, and pauses longer each time, up to an hour', async () => {
    const { versionId } = await queued(await place('A'), 'patient.txt')
    const pauses: number[] = []
    for (let round = 0; round < 9; round += 1) {
      expect((await next()).versionId).toBe(versionId)
      pauses.push((await release(versionId, true)).retryInSeconds)
      // Left alone until its pause is over, by readers and by the sweep.
      expect((await next()).claimed).toBe(false)
      expect((await sweep()).waiting).not.toContain(versionId)
      await due(versionId)
    }
    expect(pauses).toEqual([60, 120, 240, 480, 960, 1920, 3600, 3600, 3600])
    expect(await version(versionId)).toMatchObject({ status: 'queued', attempts: 0 })
    expect((await sweep()).waiting).toContain(versionId)
  })

  it('reports a file as failed after a week of outages', async () => {
    const { versionId } = await queued(await place('A'), 'week.txt')
    await next()
    await release(versionId, true)
    await due(versionId)
    await sql(
      `update public.octotek_kb_versions set outage_since = now() - interval '8 days' where id = $1`,
      [versionId]
    )
    await next()
    expect(await release(versionId, true)).toEqual({
      released: false,
      failed: 'too_many_attempts'
    })
    expect((await version(versionId)).error_code).toBe('too_many_attempts')
  })

  it('gives up after five tries when the file itself is the trouble', async () => {
    const { versionId } = await queued(await place('A'), 'odd.txt')
    for (let round = 0; round < 5; round += 1) {
      expect((await next()).claimed).toBe(true)
      await release(versionId, false)
      await due(versionId)
    }
    expect((await next()).claimed).toBe(false)
    expect((await version(versionId)).error_code).toBe('too_many_attempts')
  })

  it('still answers the service deployed before it', async () => {
    const { versionId } = await queued(await place('A'), 'rollout.txt')
    const claim = await rpc('service', 'octotek_kb_worker_claim', { p_version: versionId })
    expect(claim).toMatchObject({ claimed: true, versionId })
    expect(
      (await rpc('service', 'octotek_kb_worker_release', { p_version: versionId })).released
    ).toBe(true)
  })
})

describe('Trash that empties itself', () => {
  const trash = (at: Place, item: string) =>
    rpc(at.company.owner, 'octotek_kb_item_trash', { p_org: at.company.id, p_item: item })
  const age = (item: string, days: number) =>
    sql(
      `update public.octotek_kb_items set trashed_at = now() - make_interval(days => $2)
        where trash_root_id = $1`,
      [item, days]
    )
  const expired = async (at: Place): Promise<string[]> =>
    (await sweep()).expired
      .filter((entry: { orgId: string }) => entry.orgId === at.company.id)
      .map((entry: { itemId: string }) => entry.itemId)
  const remove = (at: Place, item: string) =>
    rpc('service', 'octotek_kb_worker_trash_delete', { p_org: at.company.id, p_item: item })

  it('deletes a folder after 30 days: files, passages, stored bytes, space, and a log entry', async () => {
    const at = await place('Policies')
    const { owner, id: org } = at.company
    const old = await folder(owner, org, at.dept.id, 'Old')
    const inner = await folder(owner, org, old.id, 'Inner')
    const gone = await file(owner, org, inner.id, 'gone.txt', [{ content: 'Zebra rule', axis: 3 }])
    const kept = await file(owner, org, at.dept.id, 'kept.txt', [{ content: 'Lion rule', axis: 9 }])
    await trash(at, old.id)
    await age(old.id, 29)
    expect(await expired(at)).toEqual([])
    expect(await remove(at, old.id)).toEqual({ deleted: false, files: 0 })

    await age(old.id, 31)
    expect(await expired(at)).toEqual([old.id])
    expect(await remove(at, old.id)).toEqual({ deleted: true, files: 1 })
    expect(await expired(at)).toEqual([])
    const left = await sql<{ id: string }>(
      'select id from public.octotek_kb_items where org_id = $1',
      [org]
    )
    expect(left.map((row) => row.id).sort()).toEqual([at.dept.id, kept.item.id].sort())
    expect((await sweep()).blobDeletes).toContain(gone.storageKey)
    const [usage] = await sql(
      `select documents, storage_bytes::int as bytes, chunks::int as chunks
         from public.octotek_kb_usage where org_id = $1`,
      [org]
    )
    expect(usage).toEqual({ documents: 1, bytes: 1000, chunks: 1 })
    expect((await search(owner, org, 'lion')).map((hit) => hit.title)).toEqual(['kept.txt'])
    const [logged] = await sql(
      `select actor_type, target_label, before ->> 'files' as files, after ->> 'reason' as reason
         from public.octotek_org_audit where org_id = $1 and action = 'kb.item_deleted'`,
      [org]
    )
    expect(logged).toEqual({
      actor_type: 'system',
      target_label: 'Old',
      files: '1',
      reason: 'trash_expired'
    })
  })

  it('leaves what was restored after the sweep listed it', async () => {
    const at = await place('Second thoughts')
    const { owner, id: org } = at.company
    const back = await folder(owner, org, at.dept.id, 'Back')
    await trash(at, back.id)
    await age(back.id, 31)
    expect(await expired(at)).toEqual([back.id])
    await rpc(owner, 'octotek_kb_item_restore', { p_org: org, p_item: back.id })
    expect(await remove(at, back.id)).toEqual({ deleted: false, files: 0 })
    expect(await children(owner, org, at.dept.id)).toEqual(['Back'])
  })

  it('will not delete part of a trashed folder, or something in use', async () => {
    const at = await place('Parts')
    const { owner, id: org } = at.company
    const outer = await folder(owner, org, at.dept.id, 'Outer')
    const part = await folder(owner, org, outer.id, 'Part')
    expect((await remove(at, part.id)).deleted).toBe(false)
    await trash(at, outer.id)
    await age(outer.id, 31)
    expect((await remove(at, part.id)).deleted).toBe(false)
  })

  it('waits while an organization is suspended, and for a week after it is back', async () => {
    const at = await place('Paused')
    const { owner, id: org } = at.company
    const old = await folder(owner, org, at.dept.id, 'Old')
    await trash(at, old.id)
    await age(old.id, 90)
    await sql(`update public.octotek_orgs set status = 'suspended' where id = $1`, [org])
    expect(await expired(at)).toEqual([])
    expect((await remove(at, old.id)).deleted).toBe(false)
    await sql(`update public.octotek_orgs set status = 'active' where id = $1`, [org])
    expect(await expired(at)).toEqual([])
    expect((await remove(at, old.id)).deleted).toBe(false)
    await sql(
      `update octotek_kb_private.reactivations set at = now() - interval '8 days' where org_id = $1`,
      [org]
    )
    // Any other change to the organization, such as a new name, makes no difference.
    await sql(`update public.octotek_orgs set name = 'New', updated_at = now() where id = $1`, [
      org
    ])
    expect(await expired(at)).toEqual([old.id])
  })

  it('makes a suspension wait for a deletion under way, and obeys one that came first', async () => {
    const at = await place('Race')
    const { owner, id: org } = at.company
    const old = await folder(owner, org, at.dept.id, 'Old')
    await trash(at, old.id)
    await age(old.id, 31)
    const suspending = await pool.connect()
    try {
      await suspending.query('begin')
      await suspending.query('select 1 from public.octotek_orgs where id = $1 for update', [org])
      const removing = remove(at, old.id)
      await suspending.query(`update public.octotek_orgs set status = 'suspended' where id = $1`, [
        org
      ])
      await new Promise((resolve) => setTimeout(resolve, 200))
      await suspending.query('commit')
      expect(await removing).toEqual({ deleted: false, files: 0 })
    } finally {
      suspending.release()
    }
  })

  it('restores nothing into a trashed folder, and spares what was restored there before', async () => {
    const at = await place('Nested')
    const { owner, id: org } = at.company
    const outer = await folder(owner, org, at.dept.id, 'Outer')
    const inner = await folder(owner, org, outer.id, 'Inner')
    await trash(at, inner.id)
    await trash(at, outer.id)
    const restore = (item: string) =>
      rpc(owner, 'octotek_kb_item_restore', { p_org: org, p_item: item })
    await expect(restore(inner.id)).rejects.toThrow('parent_trashed')
    await age(outer.id, 31)
    expect(await expired(at)).toEqual([outer.id])
    // As the restore of 0007 left it.
    await sql(
      `update public.octotek_kb_items
          set status = 'active', trashed_at = null, trashed_by = null, trash_root_id = null
        where id = $1`,
      [inner.id]
    )
    expect(await expired(at)).toEqual([])
    expect((await remove(at, outer.id)).deleted).toBe(false)
    await restore(outer.id)
    expect(await children(owner, org, outer.id)).toEqual(['Inner'])
  })
})
