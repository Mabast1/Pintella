// The Organizations section of the staff portal. The portal (src/admin.ts) checks the staff session,
// the authenticator step and the request origin before anything here runs.
import type { Viewer } from '../admin-pages'
import type { LoginConfig } from '../config'
import { seal, unseal } from '../crypto'
import { inviteLink, isInviteSecret, newInviteSecret } from './invite-links'
import {
  STAFF_ERRORS,
  companiesPage,
  companyMissingPage,
  companyPage,
  newCompanyPage,
  seatsInUseMessage,
  statusActionOf,
  statusActionTarget,
  statusConfirmPage,
  SLUG_RULE,
  type InviteNotice,
  type NewCompanyField,
  type NewCompanyValues
} from './staff-pages'
import {
  ORG_ERROR_STATUS,
  OrgError,
  type InviteMailer,
  type OrgRole,
  type OrgStatus,
  type PlanSummary,
  type StaffActor,
  type StaffOrgDetail,
  type StaffOrgStore,
  type StaffOutsideStore
} from './types'
import {
  isUuid,
  parseEmail,
  parseMemberStatus,
  parseOrgName,
  parseRole,
  readLimitedText
} from './validate'

export type StaffConsoleDeps = {
  config: LoginConfig
  store: StaffOrgStore
  mailer?: InviteMailer
  /** The switch for outside AI apps; not shown when missing. */
  outside?: StaffOutsideStore
  now: () => number
  /** The portal's own responders, so these pages carry the same security headers. */
  page: (status: number, body: string, cookies?: string[]) => Response
  redirect: (location: string, cookies?: string[]) => Response
}

/** One request from a staff member the portal has already checked. */
export type StaffRequest = {
  request: Request
  url: URL
  path: string
  staff: StaffActor
  /** Session cookies the portal refreshed; every answer must pass them on. */
  cookies: string[]
  audit: (action: string, detail?: string) => Promise<void>
}

const PAGE_SIZE = 50
const MAX_SEATS = 100_000
const NOTES_MAX = 2000
const FORM_MAX = 16 * 1024
const SLUG = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/
const ONCE_COOKIE = '__Host-octotek-admin-invite'
const ONCE_MAX_MS = 2 * 60_000
const UNSAFE_NOTE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/

const FLASH: Record<string, string> = {
  created: 'Organization created.',
  plan: 'Plan and seats saved.',
  details: 'Details saved.',
  invited: 'Invite created.',
  role: 'Role changed.',
  member: 'Member updated.',
  suspended: 'Organization suspended.',
  active: 'Organization reactivated.',
  scheduled_deletion: 'Organization scheduled for deletion.',
  outside_on:
    'Outside AI apps are allowed for this organization. An owner or admin can switch them on now.',
  outside_off: 'Outside AI apps are off for this organization.',
  outside_closed: 'The request for outside AI apps is closed.'
}

type Once = {
  o: string
  s: string
  m: string
  r: OrgRole
  k: string
  d: InviteNotice['delivery']
  x: number
}

export function isCompanyPath(path: string): boolean {
  return path === '/companies' || path.startsWith('/companies/')
}

/** "Acme Robotics, Inc." becomes "acme-robotics-inc"; empty when the name has too little to use. */
export function suggestSlug(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 40)
    .replace(/^-+|-+$/g, '')
  return SLUG.test(slug) ? slug : ''
}

function parseSeats(text: string): number | null {
  if (!/^[0-9]{1,6}$/.test(text)) return null
  const seats = Number(text)
  return seats >= 1 && seats <= MAX_SEATS ? seats : null
}

/** '' for blank; null when too long or holding control characters. */
function parseNotes(text: string): string | null {
  const notes = text.replace(/\r\n/g, '\n').trim()
  return notes.length <= NOTES_MAX && !UNSAFE_NOTE.test(notes) ? notes : null
}

const teamPlans = (plans: PlanSummary[]) => plans.filter((plan) => plan.kind === 'team')

export function createStaffConsole(deps: StaffConsoleDeps) {
  const { config, store, mailer, outside, now, page, redirect } = deps
  const sealKey = `staff-invite:${config.codeSecret}`
  const viewerOf = (req: StaffRequest): Viewer => ({ email: req.staff.email, organizations: true })

  const cookie = (value: string, maxAgeMs: number) =>
    `${ONCE_COOKIE}=${value}; Path=/; Max-Age=${Math.floor(maxAgeMs / 1000)}; Secure; HttpOnly; SameSite=Lax`

  function readOnce(req: StaffRequest, orgId: string): Once | null {
    for (const part of (req.request.headers.get('cookie') ?? '').split(';')) {
      const [name, ...rest] = part.trim().split('=')
      if (name !== ONCE_COOKIE) continue
      try {
        const once = JSON.parse(unseal(rest.join('='), sealKey)) as Once
        return once.o === orgId &&
          once.s === req.staff.userId &&
          once.x > now() &&
          isInviteSecret(once.k)
          ? once
          : null
      } catch {
        return null
      }
    }
    return null
  }

  const hasOnce = (req: StaffRequest) =>
    (req.request.headers.get('cookie') ?? '').includes(`${ONCE_COOKIE}=`)

  async function readForm(request: Request): Promise<URLSearchParams> {
    return new URLSearchParams((await readLimitedText(request, 4 * FORM_MAX)) ?? '')
  }

  const text = (form: URLSearchParams, name: string, max: number) =>
    (form.get(name) ?? '').trim().slice(0, max)

  const missing = (req: StaffRequest) => page(404, companyMissingPage(viewerOf(req)), req.cookies)

  /** Creates the link, tries the email, and carries the link to the next page in a sealed cookie. */
  async function inviteCreated(
    req: StaffRequest,
    org: { id: string; name: string },
    invite: { email: string; role: OrgRole; secret: string; expiresAt: number },
    invitedBy: string | null,
    done: string
  ): Promise<Response> {
    let delivery: InviteNotice['delivery'] = 'off'
    if (mailer) {
      try {
        await mailer.sendInvite({
          to: invite.email,
          orgName: org.name,
          role: invite.role,
          invitedBy,
          link: inviteLink(config.publicUrl || req.url.origin, invite.secret),
          expiresAt: invite.expiresAt
        })
        delivery = 'sent'
      } catch (error) {
        // Name only: a mail error's message could echo the link.
        console.error(
          'octotek-admin',
          'invite email failed',
          error instanceof Error ? error.name : ''
        )
        delivery = 'failed'
      }
    }
    const once: Once = {
      o: org.id,
      s: req.staff.userId,
      m: invite.email,
      r: invite.role,
      k: invite.secret,
      d: delivery,
      x: now() + ONCE_MAX_MS
    }
    return redirect(`/companies/${org.id}?done=${done}`, [
      ...req.cookies,
      cookie(seal(JSON.stringify(once), sealKey), ONCE_MAX_MS)
    ])
  }

  async function list(req: StaffRequest): Promise<Response> {
    const search = (req.url.searchParams.get('q') ?? '').trim().slice(0, 120)
    const pageNumber = Math.max(
      1,
      Math.min(10_000, Number.parseInt(req.url.searchParams.get('page') ?? '1', 10) || 1)
    )
    const [result, requests] = await Promise.all([
      store.list(search, PAGE_SIZE, (pageNumber - 1) * PAGE_SIZE),
      outside && !search && pageNumber === 1 ? outside.requests() : []
    ])
    await req.audit(search ? 'search_companies' : 'view_companies', search || undefined)
    return page(
      200,
      companiesPage({
        viewer: viewerOf(req),
        search,
        page: pageNumber,
        pageSize: PAGE_SIZE,
        total: result.total,
        orgs: result.orgs,
        requests,
        now: now()
      }),
      req.cookies
    )
  }

  async function newForm(req: StaffRequest): Promise<Response> {
    const plans = teamPlans(await store.plans())
    const first = plans[0]
    return page(
      200,
      newCompanyPage({
        viewer: viewerOf(req),
        plans,
        values: {
          name: '',
          slug: '',
          planKey: first?.key ?? '',
          seats: String(first?.limits.seats ?? 5),
          ownerEmail: '',
          billingEmail: '',
          notes: ''
        }
      }),
      req.cookies
    )
  }

  async function create(req: StaffRequest): Promise<Response> {
    const form = await readForm(req.request)
    const plans = teamPlans(await store.plans())
    const values: NewCompanyValues = {
      name: text(form, 'name', 200),
      slug: text(form, 'slug', 80).toLowerCase(),
      planKey: text(form, 'plan', 80),
      seats: text(form, 'seats', 12),
      ownerEmail: text(form, 'owner_email', 320),
      billingEmail: text(form, 'billing_email', 320),
      notes: (form.get('notes') ?? '').slice(0, NOTES_MAX + 200)
    }
    const errors: Partial<Record<NewCompanyField, string>> = {}
    const name = parseOrgName(values.name)
    if (!name) errors.name = 'Enter an organization name of up to 80 characters.'
    if (!values.slug && name) values.slug = suggestSlug(name)
    if (!SLUG.test(values.slug)) {
      errors.slug = values.slug
        ? `That web address part does not fit. Use ${SLUG_RULE}`
        : 'Enter a web address part: the name has too few letters or numbers to make one.'
    }
    const plan = plans.find((p) => p.key === values.planKey)
    if (!plan) errors.planKey = 'Pick a team plan.'
    const seats = parseSeats(values.seats)
    if (seats === null) errors.seats = 'Enter a whole number of seats, from 1 to 100,000.'
    const ownerEmail = parseEmail(values.ownerEmail)
    if (!ownerEmail) errors.ownerEmail = 'Enter a valid email address for the owner.'
    const billingEmail = values.billingEmail ? parseEmail(values.billingEmail) : ''
    if (billingEmail === null)
      errors.billingEmail = 'Enter a valid billing email, or leave it empty.'
    const notes = parseNotes(values.notes)
    if (notes === null) errors.notes = 'Keep the note under 2,000 characters of plain text.'
    const again = (status: number, formError?: string) =>
      page(
        status,
        newCompanyPage({ viewer: viewerOf(req), plans, values, errors, formError }),
        req.cookies
      )
    if (
      !name ||
      !plan ||
      seats === null ||
      !ownerEmail ||
      billingEmail === null ||
      notes === null
    ) {
      return again(400)
    }
    if (errors.slug) return again(400)
    const fresh = newInviteSecret(now())
    let created: StaffOrgDetail
    try {
      created = await store.create(req.staff, {
        name,
        slug: values.slug,
        planKey: plan.key,
        seatLimit: seats,
        ownerEmail,
        ...(billingEmail ? { billingEmail } : {}),
        ...(notes ? { notes } : {}),
        tokenHash: fresh.tokenHash,
        expiresAt: fresh.expiresAt
      })
    } catch (error) {
      if (!(error instanceof OrgError)) throw error
      if (error.code === 'slug_taken') {
        errors.slug = STAFF_ERRORS.slug_taken
        return again(ORG_ERROR_STATUS.slug_taken)
      }
      return again(ORG_ERROR_STATUS[error.code] ?? 400, STAFF_ERRORS[error.code])
    }
    return inviteCreated(
      req,
      created,
      { email: ownerEmail, role: 'owner', secret: fresh.secret, expiresAt: fresh.expiresAt },
      null,
      'created'
    )
  }

  async function detail(
    req: StaffRequest,
    orgId: string,
    problem?: { status: number; error: string }
  ): Promise<Response> {
    const [org, plans, outsideState] = await Promise.all([
      store.get(orgId),
      store.plans(),
      outside ? outside.get(orgId) : null
    ])
    if (!org) return missing(req)
    const cookies = [...req.cookies]
    let invite: InviteNotice | undefined
    // Only a real page view uses the link up, so a HEAD or a failed form cannot burn it.
    if (!problem && req.request.method === 'GET' && hasOnce(req)) {
      const once = readOnce(req, org.id)
      cookies.push(cookie('', 0))
      if (once) {
        invite = {
          email: once.m,
          role: once.r,
          link: inviteLink(config.publicUrl || req.url.origin, once.k),
          delivery: once.d
        }
      }
    }
    if (!problem) await req.audit('view_company', `${org.name} (${org.slug})`)
    return page(
      problem?.status ?? 200,
      companyPage({
        viewer: viewerOf(req),
        org,
        plans: teamPlans(plans),
        now: now(),
        flash: problem ? undefined : FLASH[req.url.searchParams.get('done') ?? ''],
        error: problem?.error,
        invite,
        outside: outsideState
      }),
      cookies
    )
  }

  /** A refusal shows the organization page again with one clear sentence. */
  function refused(req: StaffRequest, orgId: string, error: unknown): Promise<Response> | Response {
    if (!(error instanceof OrgError)) throw error
    if (error.code === 'org_not_found') return missing(req)
    return detail(req, orgId, {
      status: ORG_ERROR_STATUS[error.code] ?? 400,
      error: STAFF_ERRORS[error.code] ?? STAFF_ERRORS.invalid_request
    })
  }

  async function change(
    req: StaffRequest,
    orgId: string,
    done: string,
    work: () => Promise<unknown>
  ): Promise<Response> {
    try {
      await work()
    } catch (error) {
      return refused(req, orgId, error)
    }
    return redirect(`/companies/${orgId}?done=${done}`, req.cookies)
  }

  const invalid = (req: StaffRequest, orgId: string, error: string) =>
    detail(req, orgId, { status: 400, error })

  async function updatePlan(req: StaffRequest, orgId: string): Promise<Response> {
    const form = await readForm(req.request)
    const org = await store.get(orgId)
    if (!org) return missing(req)
    const planKey = text(form, 'plan', 80)
    const seats = parseSeats(text(form, 'seats', 12))
    const plans = teamPlans(await store.plans())
    if (planKey !== org.planKey && !plans.some((plan) => plan.key === planKey)) {
      return invalid(req, orgId, 'Pick a team plan.')
    }
    if (seats === null) {
      return invalid(req, orgId, 'Enter a whole number of seats, from 1 to 100,000.')
    }
    if (seats < org.seats.used) {
      return detail(req, orgId, {
        status: ORG_ERROR_STATUS.seats_below_usage,
        error: seatsInUseMessage(org.seats.used)
      })
    }
    try {
      await store.update(req.staff, orgId, {
        ...(planKey !== org.planKey ? { planKey } : {}),
        ...(seats !== org.seatLimit ? { seatLimit: seats } : {})
      })
    } catch (error) {
      // Someone took a seat between the check above and the write.
      if (error instanceof OrgError && error.code === 'seats_below_usage') {
        const latest = await store.get(orgId)
        return detail(req, orgId, {
          status: ORG_ERROR_STATUS.seats_below_usage,
          error: latest ? seatsInUseMessage(latest.seats.used) : STAFF_ERRORS.seats_below_usage
        })
      }
      return refused(req, orgId, error)
    }
    return redirect(`/companies/${orgId}?done=plan`, req.cookies)
  }

  async function updateDetails(req: StaffRequest, orgId: string): Promise<Response> {
    const form = await readForm(req.request)
    const name = parseOrgName(text(form, 'name', 200))
    const billingText = text(form, 'billing_email', 320)
    const billingEmail = billingText ? parseEmail(billingText) : ''
    const notes = parseNotes((form.get('notes') ?? '').slice(0, NOTES_MAX + 200))
    if (!name) return invalid(req, orgId, 'Enter an organization name of up to 80 characters.')
    if (billingEmail === null) {
      return invalid(req, orgId, 'Enter a valid billing email, or leave it empty.')
    }
    if (notes === null) {
      return invalid(req, orgId, 'Keep the note under 2,000 characters of plain text.')
    }
    return change(req, orgId, 'details', () =>
      store.update(req.staff, orgId, {
        name,
        billingEmail: billingEmail || null,
        notes: notes || null
      })
    )
  }

  async function statusConfirm(req: StaffRequest, orgId: string, which: string): Promise<Response> {
    const action = statusActionOf(which)
    const org = action ? await store.get(orgId) : null
    if (!action || !org) return missing(req)
    return page(200, statusConfirmPage({ viewer: viewerOf(req), org, action }), req.cookies)
  }

  async function setStatus(req: StaffRequest, orgId: string): Promise<Response> {
    const form = await readForm(req.request)
    const status = text(form, 'status', 40)
    const action =
      status === 'suspended'
        ? 'suspend'
        : status === 'active'
          ? 'reactivate'
          : status === 'scheduled_deletion'
            ? 'delete'
            : null
    const org = await store.get(orgId)
    if (!org) return missing(req)
    if (!action) return invalid(req, orgId, STAFF_ERRORS.invalid_request)
    if (statusActionTarget(action).typed && text(form, 'confirm', 80).toLowerCase() !== org.slug) {
      return page(
        400,
        statusConfirmPage({
          viewer: viewerOf(req),
          org,
          action,
          error: `That did not match. Type ${org.slug} exactly to confirm.`
        }),
        req.cookies
      )
    }
    return change(req, orgId, status, () => store.setStatus(req.staff, orgId, status as OrgStatus))
  }

  async function invite(req: StaffRequest, orgId: string, owner: boolean): Promise<Response> {
    const form = await readForm(req.request)
    const email = parseEmail(form.get('email') ?? '')
    const role = owner ? 'owner' : parseRole(form.get('role') ?? '')
    if (!email) return invalid(req, orgId, 'Enter a valid email address.')
    if (!role) return invalid(req, orgId, 'Pick a role for the invite.')
    const org = await store.get(orgId)
    if (!org) return missing(req)
    const fresh = newInviteSecret(now())
    const sent = { email, tokenHash: fresh.tokenHash, expiresAt: fresh.expiresAt }
    try {
      await (owner
        ? store.inviteOwner(req.staff, orgId, sent)
        : store.inviteMember(req.staff, orgId, { ...sent, role }))
    } catch (error) {
      return refused(req, orgId, error)
    }
    return inviteCreated(
      req,
      org,
      { email, role, secret: fresh.secret, expiresAt: fresh.expiresAt },
      owner ? null : 'OctoTEK Support',
      'invited'
    )
  }

  async function memberRole(req: StaffRequest, orgId: string, userId: string): Promise<Response> {
    const role = parseRole((await readForm(req.request)).get('role') ?? '')
    if (!role) return invalid(req, orgId, 'Pick a role.')
    return change(req, orgId, 'role', () => store.setMemberRole(req.staff, orgId, userId, role))
  }

  async function memberStatus(req: StaffRequest, orgId: string, userId: string): Promise<Response> {
    const status = parseMemberStatus((await readForm(req.request)).get('status') ?? '')
    if (!status) return invalid(req, orgId, STAFF_ERRORS.invalid_request)
    return change(req, orgId, 'member', () =>
      store.setMemberStatus(req.staff, orgId, userId, status)
    )
  }

  async function setOutside(
    req: StaffRequest,
    orgId: string,
    switches: StaffOutsideStore
  ): Promise<Response> {
    const value = (await readForm(req.request)).get('on')
    if (value === 'close') {
      return change(req, orgId, 'outside_closed', () => switches.set(req.staff, orgId, null))
    }
    if (value !== '1' && value !== '0') return invalid(req, orgId, STAFF_ERRORS.invalid_request)
    const on = value === '1'
    return change(req, orgId, on ? 'outside_on' : 'outside_off', () =>
      switches.set(req.staff, orgId, on)
    )
  }

  async function handle(req: StaffRequest): Promise<Response> {
    const get = req.request.method !== 'POST'
    if (req.path === '/companies') return get ? list(req) : create(req)
    if (req.path === '/companies/new') return get ? newForm(req) : missing(req)
    const [orgId, ...rest] = req.path.slice('/companies/'.length).split('/')
    if (!isUuid(orgId)) return missing(req)
    const sub = rest.join('/')
    if (get) {
      if (sub === '') return detail(req, orgId)
      if (rest.length === 2 && rest[0] === 'status') return statusConfirm(req, orgId, rest[1])
      return missing(req)
    }
    switch (sub) {
      case 'plan':
        return updatePlan(req, orgId)
      case 'details':
        return updateDetails(req, orgId)
      case 'status':
        return setStatus(req, orgId)
      case 'owner-invite':
        return invite(req, orgId, true)
      case 'members/invite':
        return invite(req, orgId, false)
      case 'outside':
        return outside ? setOutside(req, orgId, outside) : missing(req)
    }
    if (rest.length === 3 && rest[0] === 'members' && isUuid(rest[1])) {
      if (rest[2] === 'role') return memberRole(req, orgId, rest[1])
      if (rest[2] === 'status') return memberStatus(req, orgId, rest[1])
    }
    return missing(req)
  }

  return { handle }
}
