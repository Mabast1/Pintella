import { randomUUID } from 'node:crypto'
import { afterAll, describe, it } from 'vitest'
import { createSupabaseOrgStore, createSupabaseStaffOrgStore } from '../../src/orgs/supabase-store'
import { runParityScenario } from '../orgs-parity'
import { config, dataApi } from './data-api'
import { closePool, inDays, makeStaff, sql, tokenHash, type Person } from './helpers'

afterAll(closePool)

describe('the database functions', () => {
  it('follow the same scenario as the in-memory stores (see test/orgs-parity.test.ts)', async () => {
    const staffRow = await makeStaff()
    const people: Person[] = []
    const api = dataApi(people)
    await runParityScenario({
      store: createSupabaseOrgStore(config, api),
      staff: createSupabaseStaffOrgStore(config, api),
      staffActor: { userId: staffRow.p_staff_user, email: staffRow.p_staff_email },
      now: Date.now,
      async person(label, options) {
        const person = { id: randomUUID(), email: `${label}@parity.test` }
        await sql(
          `insert into auth.users (id, email, email_confirmed_at)
             values ($1, $2, case when $3 then now() end)`,
          [person.id, person.email, options?.confirmed !== false]
        )
        people.push(person)
        return { ...person, token: person.id }
      },
      async plantInvite(orgId, email, role) {
        const hash = tokenHash()
        const [row] = await sql<{ id: string }>(
          `insert into public.octotek_org_invites (org_id, email, role, token_hash, expires_at)
             values ($1, $2, $3, $4, $5) returning id`,
          [orgId, email, role, hash, inDays(14)]
        )
        return { id: row.id, tokenHash: hash }
      },
      async expireInvite(inviteId) {
        await sql(
          `update public.octotek_org_invites set expires_at = now() - interval '1 minute' where id = $1`,
          [inviteId]
        )
      },
      async deletePerson(id) {
        await sql(`delete from auth.users where id = $1`, [id])
      }
    })
  })
})
