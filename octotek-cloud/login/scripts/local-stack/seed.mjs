// Seed data for the local stack: one staff member and two demo organizations, made through the real
// database functions so they obey the same rules as anything created in the consoles.
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import pg from 'pg'

export const STAFF_EMAIL = 'staff@octotek.io'

const secret = () => randomBytes(32).toString('base64url')
const hashOf = (value) => createHash('sha256').update(value).digest('hex')
const inTwoWeeks = () => new Date(Date.now() + 14 * 24 * 60 * 60_000).toISOString()

/** Returns what was added, for the start-up message. Safe to run again: existing rows are kept. */
export async function seed({ databaseUrl, publicUrl }) {
  const db = new pg.Client({ connectionString: databaseUrl })
  await db.connect()
  const one = async (text, params) => (await db.query(text, params)).rows[0]
  async function person(email, name) {
    const existing = await one(`select id from auth.users where lower(email) = $1`, [email])
    if (existing) {
      return existing.id
    }
    const id = randomUUID()
    await db.query(
      `insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values ($1, $2, now(), $3)`,
      [id, email, JSON.stringify(name ? { full_name: name } : {})]
    )
    await db.query(
      `insert into auth.identities (user_id, provider, identity_data) values ($1, 'email', $2)`,
      [id, JSON.stringify({ email, sub: id })]
    )
    return id
  }
  // One call as a signed-in person, the way the Data API sets it up.
  async function as(userId, text, params) {
    await db.query('begin')
    try {
      await db.query(`select set_config('request.jwt.claims', $1, true)`, [
        JSON.stringify({ sub: userId, role: 'authenticated' })
      ])
      const row = (await db.query(text, params)).rows[0]
      await db.query('commit')
      return row
    } catch (error) {
      await db.query('rollback')
      throw error
    }
  }

  const added = { staff: STAFF_EMAIL, organizations: [] }
  try {
    const staffId = await person(STAFF_EMAIL, 'Local Staff')
    await db.query(
      `insert into public.octotek_staff (user_id, email) values ($1, $2) on conflict (user_id) do nothing`,
      [staffId, STAFF_EMAIL]
    )
    const organization = async ({ name, slug, seats, owner }) => {
      if (await one(`select 1 from public.octotek_orgs where slug = $1`, [slug])) {
        return null
      }
      const ownerSecret = secret()
      const { detail } = await one(
        `select public.octotek_staff_org_create($1, $2, $3, $4, 'team', $5, $6, null, 'Demo organization from the local seed', $7, $8) as detail`,
        [staffId, STAFF_EMAIL, name, slug, seats, owner, hashOf(ownerSecret), inTwoWeeks()]
      )
      return { id: detail.id, name, slug, owner, ownerSecret }
    }

    const acme = await organization({
      name: 'Acme Robotics',
      slug: 'acme',
      seats: 5,
      owner: 'olivia@acme.test'
    })
    if (acme) {
      const olivia = await person(acme.owner, 'Olivia Owner')
      await as(olivia, `select public.octotek_org_invite_accept($1)`, [hashOf(acme.ownerSecret)])
      const marco = await person('marco@acme.test', 'Marco Member')
      const marcoSecret = secret()
      await as(olivia, `select public.octotek_org_invite_create($1, $2, 'member', $3, $4)`, [
        acme.id,
        'marco@acme.test',
        hashOf(marcoSecret),
        inTwoWeeks()
      ])
      await as(marco, `select public.octotek_org_invite_accept($1)`, [hashOf(marcoSecret)])
      const pendingSecret = secret()
      await as(olivia, `select public.octotek_org_invite_create($1, $2, 'admin', $3, $4)`, [
        acme.id,
        'ada@acme.test',
        hashOf(pendingSecret),
        inTwoWeeks()
      ])
      added.organizations.push({
        name: acme.name,
        slug: acme.slug,
        note: 'owner olivia@acme.test, member marco@acme.test',
        pending: { email: 'ada@acme.test', link: `${publicUrl}/join/${pendingSecret}` }
      })
    }
    const globex = await organization({
      name: 'Globex',
      slug: 'globex',
      seats: 2,
      owner: 'gary@globex.test'
    })
    if (globex) {
      added.organizations.push({
        name: globex.name,
        slug: globex.slug,
        note: 'nobody has joined yet',
        pending: { email: globex.owner, link: `${publicUrl}/join/${globex.ownerSecret}` }
      })
    }
  } finally {
    await db.end()
  }
  return added
}
