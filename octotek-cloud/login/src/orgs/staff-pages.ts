// The Organizations section of the staff portal: list, create form, detail and confirmation pages.
import { errorBox, shell, when, type Viewer } from '../admin-pages'
import { escapeHtml as e } from '../pages'
import { KNOWLEDGE_AUDIT_NAMES } from './knowledge-audit'
import {
  ROLE_RANK,
  type MemberStatus,
  type OrgAuditEntry,
  type OrgErrorCode,
  type OrgInvite,
  type OrgMember,
  type OrgRole,
  type OrgStatus,
  type PlanSummary,
  type StaffOrgDetail,
  type StaffOrgRow,
  type StaffOutsideRequest,
  type StaffOutsideState
} from './types'

export const SLUG_RULE =
  '3 to 40 characters: lowercase letters, numbers and hyphens, starting and ending with a letter or number.'

export const STAFF_ERRORS: Record<OrgErrorCode, string> = {
  not_signed_in: 'Your session ended. Sign in again.',
  org_not_found: 'That organization does not exist.',
  forbidden: 'Your staff account is not allowed to do that.',
  org_suspended: 'This organization is not active. Reactivate it first.',
  seat_limit_reached: 'All seats are in use. Raise the seat limit first.',
  seats_below_usage: 'More seats than that are in use. Free seats first.',
  already_member: 'That person is already a member of this organization.',
  already_invited: 'That email already has a pending invite.',
  invite_not_found: 'That invite no longer exists.',
  invite_email_mismatch: 'That invite was sent to a different email address.',
  member_not_found: 'That person is not a member of this organization.',
  role_not_allowed: 'That role cannot be given here.',
  last_owner: 'An organization always keeps at least one owner. Make someone else an owner first.',
  primary_owner_protected:
    'The primary owner cannot be changed here. They need to transfer primary ownership first.',
  personal_org: 'Personal spaces have no members, invites or seats to manage.',
  slug_taken: 'That web address part is taken or reserved. Pick another.',
  support_access_required:
    'This organization has not turned on support access, so member actions are off.',
  group_not_found: 'That group no longer exists.',
  name_taken: 'Another group already has that name.',
  limit_reached: 'That is over the limit for groups or group members.',
  outside_off: 'Outside AI apps are off for this organization.',
  outside_blocked: 'This person may not connect outside AI apps.',
  app_not_allowed: 'This organization does not allow that kind of app.',
  connection_not_found: 'That app was already disconnected.',
  sign_in_not_found: 'That sign-in is no longer valid.',
  item_not_found: 'That department or file no longer exists.',
  invalid_request: 'Something in that form was not valid. Check it and try again.',
  rate_limited: 'Too many requests. Wait a minute and try again.'
}

export const seatsInUseMessage = (used: number) =>
  `${used} ${used === 1 ? 'seat is' : 'seats are'} in use. Free seats first.`

const STYLE = `
/* Organizations */
.head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.crumb { margin: 0 0 14px; font-size: 13px; color: var(--muted); }
.crumb a { text-decoration: none; }
.crumb a:hover { text-decoration: underline; }
.titlerow { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 4px; }
.titlerow h1 { margin: 0; }
.titlerow .pill { margin: 0; font-size: 12px; padding: 2px 10px; }
.mono { font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace; font-size: 12.5px; }
a.primary { display: inline-flex; align-items: center; height: 38px; padding: 0 16px; border-radius: 10px; background: var(--pink);
  color: #fff; font-weight: 600; text-decoration: none; white-space: nowrap; }
a.primary:hover { background: var(--pink-deep); }
a:focus-visible, button:focus-visible, summary:focus-visible { outline: 2px solid var(--pink); outline-offset: 2px; }
td a { text-decoration: none; }
td a:hover { text-decoration: underline; }
td .muted { font-size: 12.5px; }
.tight th, .tight td { padding-left: 10px; padding-right: 10px; }
.tight th:first-child, .tight td:first-child { padding-left: 16px; }
.tight th:last-child, .tight td:last-child { padding-right: 16px; }
td.clip { max-width: 204px; overflow: hidden; text-overflow: ellipsis; }
td.clip div { overflow: hidden; text-overflow: ellipsis; }
td.person { max-width: 236px; }
.panel.open { overflow: visible; }
.meter { display: inline-block; width: 44px; height: 6px; border-radius: 3px; background: var(--line); overflow: hidden;
  vertical-align: middle; margin-right: 10px; }
.meter i { display: block; height: 100%; border-radius: 3px; background: var(--text); opacity: 0.5; }
.meter.high i { background: var(--pink); opacity: 1; }
.meter.wide { display: block; width: 100%; height: 8px; border-radius: 4px; margin: 0; }
.meter.wide i { border-radius: 4px; }
.box { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 18px; }
.box p { margin: 0 0 12px; }
.box p:last-child { margin-bottom: 0; }
.box.danger { border-color: rgba(242, 78, 110, 0.35); }
.seats { display: grid; grid-template-columns: minmax(220px, 1fr) minmax(0, 2fr); gap: 28px; align-items: center; margin-top: 20px; }
.seats .use { font-size: 13px; color: var(--muted); margin-bottom: 10px; }
.seats .use b { font-size: 26px; letter-spacing: -0.02em; color: var(--text); font-variant-numeric: tabular-nums; margin-right: 4px; }
.seatgrid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); }
.seatgrid div { padding: 2px 16px; border-left: 1px solid var(--line); }
.seatgrid b { display: block; font-size: 20px; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
.seatgrid span { color: var(--muted); font-size: 12px; }
.split { display: grid; grid-template-columns: minmax(0, 1fr) 372px; gap: 24px; align-items: start; margin-top: 28px; }
.sec { margin-bottom: 28px; }
.sec h2 { margin: 0 0 12px; }
.sec h2 .count { color: var(--muted); font-weight: 500; margin-left: 6px; }
.form { display: grid; gap: 14px; margin: 0; }
.field { display: grid; gap: 6px; min-width: 0; align-content: start; }
.field label { font-size: 13px; font-weight: 600; }
.field label .opt { color: var(--muted); font-weight: 500; }
.field .hint { color: var(--muted); font-size: 12px; }
.field .err { color: var(--soft); font-size: 12px; font-weight: 500; }
.field input, .field select, .field textarea { width: 100%; }
select, textarea { border-radius: 10px; border: 1px solid var(--line); font: inherit; background-color: var(--field); color: inherit; }
select { height: 38px; padding: 0 34px 0 12px; appearance: none; -webkit-appearance: none; background-repeat: no-repeat; background-position: right 12px center;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6'%3E%3Cpath d='M1 1l4 4 4-4' fill='none' stroke='%23908a92' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E"); }
select option { background: var(--card); color: var(--text); }
textarea { min-height: 76px; padding: 9px 12px; resize: vertical; line-height: 1.45; }
select:focus, textarea:focus { outline: none; border-color: var(--pink); box-shadow: 0 0 0 3px rgba(242, 78, 110, 0.18); }
input[aria-invalid="true"], select[aria-invalid="true"] { border-color: var(--pink); }
input::placeholder, textarea::placeholder { color: var(--muted); opacity: 0.7; }
.row2 { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; align-items: start; }
.actions { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.actions form { margin: 0; }
.btn.danger { color: var(--soft); border-color: rgba(242, 78, 110, 0.45); }
.btn.danger:hover { background: rgba(242, 78, 110, 0.12); border-color: var(--pink); }
.narrow { max-width: 640px; }
.once { background: rgba(95, 211, 154, 0.10); border: 1px solid rgba(95, 211, 154, 0.4); border-radius: 14px; padding: 16px 18px; margin: 0 0 20px; }
.once h2 { margin: 0 0 4px; }
.once p { margin: 0 0 12px; }
.once .share input { height: 38px; }
.once .share .btn { height: 38px; padding: 0 16px; }
.once .note { margin: 10px 0 0; }
.acting { background: rgba(242, 78, 110, 0.10); border: 1px solid rgba(242, 78, 110, 0.30); border-radius: 12px; padding: 14px 16px; margin-bottom: 12px; }
.acting strong { display: block; margin-bottom: 2px; }
.acting .inline { display: grid; grid-template-columns: minmax(0, 1fr) 140px auto; gap: 8px; margin-top: 12px; align-items: end; }
.acting .inline button.primary { height: 38px; }
details.act > summary { list-style: none; display: inline-flex; align-items: center; height: 28px; padding: 0 10px; border-radius: 8px; border: 1px solid var(--line);
  background: var(--field); font-size: 12.5px; font-weight: 500; cursor: pointer; }
details.act > summary::-webkit-details-marker { display: none; }
details.act > summary:hover { border-color: var(--pink); }
details.act { position: relative; display: inline-block; }
details.act[open] > summary { border-color: var(--pink); }
.act-body { position: absolute; right: 0; top: 34px; z-index: 2; display: grid; gap: 10px; width: 264px; padding: 12px; white-space: normal;
  background: var(--card); border: 1px solid var(--line); border-radius: 12px; box-shadow: 0 12px 32px rgba(0, 0, 0, 0.28); }
.act-body details.act { display: block; }
.act-body .act-body { position: static; width: auto; padding: 10px 0 0; border: 0; border-radius: 0; box-shadow: none; background: none; font-size: 12.5px; }
.act-body form { display: flex; gap: 8px; align-items: center; margin: 0; }
.act-body select { height: 32px; font-size: 13px; flex: 1; }
.act-body .btn { height: 32px; }
.status-list { display: grid; gap: 14px; margin-top: 14px; }
.status-list > div { display: grid; gap: 8px; justify-items: start; padding-top: 14px; border-top: 1px solid var(--line); }
.status-list p { margin: 0; color: var(--muted); font-size: 13px; }
.owner { display: grid; gap: 2px; overflow-wrap: anywhere; }
.owner .muted { font-size: 12px; }
.kv { padding: 0; gap: 8px 16px; margin-bottom: 14px; }
.kv dd { min-width: 0; overflow-wrap: anywhere; }
.blank { text-align: center; padding: 56px 24px; }
.blank h2 { margin: 0 0 6px; font-size: 17px; }
.blank p { color: var(--muted); margin: 0 auto 20px; max-width: 420px; }
@media (prefers-color-scheme: light) { .field .err, .btn.danger { color: #8a1f30; } }
@media (max-width: 980px) {
  .split, .seats { grid-template-columns: minmax(0, 1fr); }
  .seatgrid { grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); row-gap: 12px; }
  .seatgrid div:first-child { border-left: 0; padding-left: 0; }
  .acting .inline, .row2 { grid-template-columns: minmax(0, 1fr); }
}
`

const page = (viewer: Viewer, title: string, body: string) =>
  shell('companies', viewer, title, body, STYLE)

// ---- formatting ----

const ROLE_NAMES: Record<OrgRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  member: 'Member',
  guest: 'Guest'
}
const MEMBER_STATUS_NAMES: Record<MemberStatus, string> = {
  active: 'Active',
  suspended: 'Suspended',
  removed: 'Removed'
}
const STATUS_NAMES: Record<OrgStatus, string> = {
  active: 'Active',
  suspended: 'Suspended',
  scheduled_deletion: 'Scheduled for deletion'
}

const statusPill = (status: OrgStatus) =>
  `<span class="pill ${status === 'active' ? 'ok' : 'warn'}">${e(STATUS_NAMES[status] ?? status)}</span>`

/** An exact time, for anything staff act on: "Dec 30, 2026, 14:05 UTC". */
function stamp(value: string): string {
  const at = Date.parse(value)
  if (!Number.isFinite(at)) return 'an unknown time'
  const date = new Date(at)
  const day = date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC'
  })
  return `${day}, ${date.toISOString().slice(11, 16)} UTC`
}

function shortDay(value: string): string {
  const at = Date.parse(value)
  return Number.isFinite(at)
    ? new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
    : 'unknown'
}

function meter(used: number, limit: number, wide = false): string {
  const share = limit > 0 ? Math.min(1, Math.max(0, used / limit)) : 1
  const width = used > 0 ? Math.max(4, Math.round(share * 100)) : 0
  return `<span class="meter${wide ? ' wide' : ''}${share >= 0.9 ? ' high' : ''}" role="img" aria-label="${used} of ${limit} seats in use"><i style="width:${width}%"></i></span>`
}

const count = (value: number) => (Number.isFinite(value) ? String(Math.trunc(value)) : '0')

type FieldOptions = {
  id: string
  name: string
  label: string
  value?: string
  type?: string
  hint?: string
  error?: string
  optional?: boolean
  attrs?: string
}

function describedBy(o: { id: string; hint?: string; error?: string }): string {
  const ids = [o.error ? `${o.id}-err` : '', o.hint ? `${o.id}-hint` : ''].filter(Boolean)
  return `${ids.length ? ` aria-describedby="${ids.join(' ')}"` : ''}${o.error ? ' aria-invalid="true"' : ''}`
}

const fieldLabel = (o: { id: string; label: string; optional?: boolean }) =>
  `<label for="${o.id}">${e(o.label)}${o.optional ? ' <span class="opt">(optional)</span>' : ''}</label>`

const fieldNotes = (o: { id: string; hint?: string; error?: string }) =>
  `${o.error ? `<div class="err" id="${o.id}-err">${e(o.error)}</div>` : ''}${o.hint ? `<div class="hint" id="${o.id}-hint">${e(o.hint)}</div>` : ''}`

function field(o: FieldOptions): string {
  return `<div class="field">${fieldLabel(o)}<input id="${o.id}" name="${o.name}" type="${o.type ?? 'text'}" value="${e(o.value ?? '')}"${describedBy(o)}${o.attrs ? ` ${o.attrs}` : ''}>${fieldNotes(o)}</div>`
}

function textArea(o: FieldOptions): string {
  return `<div class="field">${fieldLabel(o)}<textarea id="${o.id}" name="${o.name}"${describedBy(o)}${o.attrs ? ` ${o.attrs}` : ''}>${e(o.value ?? '')}</textarea>${fieldNotes(o)}</div>`
}

function selectField(o: FieldOptions & { options: { value: string; label: string }[] }): string {
  const options = o.options
    .map(
      (option) =>
        `<option value="${e(option.value)}"${option.value === o.value ? ' selected' : ''}>${e(option.label)}</option>`
    )
    .join('')
  return `<div class="field">${fieldLabel(o)}<select id="${o.id}" name="${o.name}"${describedBy(o)}>${options}</select>${fieldNotes(o)}</div>`
}

const planOptions = (plans: PlanSummary[]) =>
  plans.map((plan) => ({ value: plan.key, label: plan.name }))

// ---- list ----

function requestsBox(requests: StaffOutsideRequest[], now: number): string {
  if (!requests.length) return ''
  const rows = requests
    .map(
      (request) =>
        `<tr><td class="clip"><a href="/companies/${encodeURIComponent(request.orgId)}#outside"><strong>${e(request.orgName)}</strong></a></td><td class="clip">${e(request.requestedBy ?? 'Unknown')}</td><td>${request.requestNote ? e(request.requestNote) : '<span class="muted">No note</span>'}</td><td>${when(request.requestedAt, now)}</td></tr>`
    )
    .join('')
  return `<section class="sec"><h2>Requests for outside AI apps</h2><div class="panel"><table class="tight"><thead><tr><th>Organization</th><th>Asked by</th><th>Note</th><th>When</th></tr></thead><tbody>${rows}</tbody></table></div></section>`
}

export function companiesPage(args: {
  viewer: Viewer
  search: string
  page: number
  pageSize: number
  total: number
  orgs: StaffOrgRow[]
  /** Organizations waiting for outside AI apps. */
  requests?: StaffOutsideRequest[]
  now: number
}): string {
  const { search, pageSize, total, orgs, now } = args
  const q = search ? `&q=${encodeURIComponent(search)}` : ''
  const rows = orgs
    .map((org) => {
      const owner = org.primaryOwnerEmail
        ? `<span title="${e(org.primaryOwnerEmail)}">${e(org.primaryOwnerEmail)}</span>`
        : org.pendingOwnerEmail
          ? `<span class="muted" title="${e(org.pendingOwnerEmail)}">Owner invite pending: ${e(org.pendingOwnerEmail)}</span>`
          : '<span class="muted">No owner yet</span>'
      const support = org.supportAccessUntil
        ? `<span class="pill warn">On</span><span class="muted" title="${e(stamp(org.supportAccessUntil))}">until ${e(shortDay(org.supportAccessUntil))}</span>`
        : '<span class="muted">Off</span>'
      return `<tr><td class="clip"><a href="/companies/${encodeURIComponent(org.id)}" title="${e(org.name)}"><strong>${e(org.name)}</strong></a><div class="muted mono">/company/${e(org.slug)}</div></td>
<td>${e(org.planName)}</td>
<td>${meter(org.seatsUsed, org.seatLimit)}<span class="num">${count(org.seatsUsed)} / ${count(org.seatLimit)}</span></td>
<td class="num">${count(org.members)}</td><td class="clip">${owner}</td><td>${statusPill(org.status)}</td><td>${support}</td><td>${when(org.createdAt, now)}</td></tr>`
    })
    .join('')
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const pager = `<div class="pager">${args.page > 1 ? `<a href="/companies?page=${args.page - 1}${q}">Previous</a>` : ''}<span>Page ${args.page} of ${pages} · ${total} ${total === 1 ? 'company' : 'companies'}</span>${args.page < pages ? `<a href="/companies?page=${args.page + 1}${q}">Next</a>` : ''}</div>`
  const empty = search
    ? `<div class="panel"><div class="empty">No organizations match. <a href="/companies">Clear the search</a></div></div>`
    : `<div class="panel"><div class="blank"><h2>No organizations yet</h2><p>Create an organization to give a client its own workspace, seats and an owner invite.</p><a class="primary" href="/companies/new">New organization</a></div></div>`
  return page(
    args.viewer,
    'Organizations',
    `<div class="head"><div><h1>Organizations</h1><p class="sub">Team workspaces, their plans and seats. Search by name, web address or owner email.</p></div><a class="primary" href="/companies/new">New organization</a></div>
<form class="search" method="get" action="/companies"><input name="q" value="${e(search)}" placeholder="Name, web address or owner email" aria-label="Search organizations"><button class="primary" type="submit">Search</button></form>
${requestsBox(args.requests ?? [], now)}${
      orgs.length
        ? `<div class="panel"><table class="tight"><thead><tr><th>Organization</th><th>Plan</th><th>Seats</th><th class="num">Members</th><th>Owner</th><th>Status</th><th>Support access</th><th>Created</th></tr></thead><tbody>${rows}</tbody></table></div>${pager}`
        : empty
    }`
  )
}

// ---- create ----

export type NewCompanyValues = {
  name: string
  slug: string
  planKey: string
  seats: string
  ownerEmail: string
  billingEmail: string
  notes: string
}

export type NewCompanyField = keyof NewCompanyValues

export function newCompanyPage(args: {
  viewer: Viewer
  plans: PlanSummary[]
  values: NewCompanyValues
  errors?: Partial<Record<NewCompanyField, string>>
  formError?: string
}): string {
  const { values, plans } = args
  const errors = args.errors ?? {}
  const problems = Object.keys(errors).length
  const summary =
    args.formError ??
    (problems ? `Fix the ${problems === 1 ? 'field' : `${problems} fields`} marked below.` : '')
  return page(
    args.viewer,
    'New organization',
    `<p class="crumb"><a href="/companies">Organizations</a> / New</p>
<h1>New organization</h1><p class="sub">Creates the organization workspace and an invite for its first owner. Invoicing stays manual.</p>
<div class="narrow">${summary ? `<div class="error" role="alert">${e(summary)}</div>` : ''}
<form class="box form" method="post" action="/companies" novalidate>
${field({ id: 'name', name: 'name', label: 'Organization name', value: values.name, error: errors.name, attrs: 'maxlength="80" required autocomplete="off" autofocus' })}
${field({ id: 'slug', name: 'slug', label: 'Web address part', value: values.slug, error: errors.slug, hint: `The organization signs in at /company/<this>. Leave it empty to make one from the name. ${SLUG_RULE}`, attrs: 'maxlength="40" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="acme"' })}
<div class="row2">
${
  plans.length
    ? selectField({
        id: 'plan',
        name: 'plan',
        label: 'Plan',
        value: values.planKey,
        error: errors.planKey,
        options: planOptions(plans)
      })
    : `<div class="field"><span class="hint">No team plans are set up.</span></div>`
}
${field({ id: 'seats', name: 'seats', label: 'Seats', type: 'number', value: values.seats, error: errors.seats, hint: 'Members and pending invites each take one seat. Guests do not.', attrs: 'min="1" max="100000" step="1" inputmode="numeric" required' })}
</div>
${field({ id: 'owner', name: 'owner_email', label: 'Owner email', type: 'email', value: values.ownerEmail, error: errors.ownerEmail, hint: 'Gets the first invite and becomes the primary owner when they accept.', attrs: 'maxlength="254" required autocomplete="off"' })}
${field({ id: 'billing', name: 'billing_email', label: 'Billing email', type: 'email', value: values.billingEmail, error: errors.billingEmail, optional: true, attrs: 'maxlength="254" autocomplete="off"' })}
${textArea({ id: 'notes', name: 'notes', label: 'Staff note', value: values.notes, error: errors.notes, optional: true, hint: 'Only OctoTEK staff see this.', attrs: 'maxlength="2000"' })}
<div class="actions"><button class="primary" type="submit">Create organization</button><a class="btn quiet" href="/companies">Cancel</a></div>
</form></div>`
  )
}

// ---- detail ----

export type InviteNotice = {
  email: string
  role: OrgRole
  link: string
  /** 'off' when no mailer is configured. */
  delivery: 'sent' | 'failed' | 'off'
}

const DELIVERY_TEXT: Record<InviteNotice['delivery'], string> = {
  sent: 'The invite email was sent.',
  failed: 'The invite email could not be sent. Send this link yourself.',
  off: 'Invite email is not set up, so no email was sent. Send this link yourself.'
}

function inviteNotice(notice: InviteNotice): string {
  return `<section class="once" aria-label="Invite link"><h2>Invite link for ${e(notice.email)}</h2>
<p>${e(DELIVERY_TEXT[notice.delivery])} It works once, only for that address, for 14 days.</p>
<div class="share"><input class="mono" readonly value="${e(notice.link)}" aria-label="Invite link"><button class="btn pink" type="button" data-copy="${e(notice.link)}">Copy link</button></div>
<p class="note">This link is shown only this once. If it gets lost, send a new invite.</p></section>`
}

const AUDIT_NAMES: Record<string, string> = {
  'org.created': 'Created the organization',
  'org.renamed': 'Renamed the organization',
  'org.updated': 'Changed organization details',
  'org.plan_changed': 'Changed the plan',
  'org.seats_changed': 'Changed the seat limit',
  'org.billing_changed': 'Changed the billing email',
  'org.status_changed': 'Changed the status',
  'org.primary_owner_transferred': 'Transferred primary ownership',
  'owner.primary_transferred': 'Transferred primary ownership',
  'member.invited': 'Invited',
  'member.joined': 'Joined the organization',
  'member.left': 'Left the organization',
  'member.removed': 'Removed',
  'member.suspended': 'Suspended',
  'member.reactivated': 'Reactivated',
  'member.role_changed': 'Changed the role of',
  'invite.resent': 'Resent the invite to',
  'invite.revoked': 'Revoked the invite to',
  'support_access.granted': 'Turned on support access',
  'support_access.revoked': 'Turned off support access',
  'group.created': 'Created the group',
  'group.updated': 'Changed the group',
  'group.deleted': 'Deleted the group',
  'group.members_added': 'Added members to the group',
  'group.members_removed': 'Removed members from the group',
  ...KNOWLEDGE_AUDIT_NAMES
}

const AUDIT_SELF_ACTIONS = new Set([
  'member.joined',
  'member.left',
  'support_access.granted',
  'support_access.revoked'
])

const AUDIT_VALUE_KEYS = ['role', 'status', 'seatLimit', 'planKey', 'name'] as const
const AUDIT_VALUE_NAMES: Record<string, string> = {
  ...ROLE_NAMES,
  ...STATUS_NAMES,
  removed: 'Removed'
}

function auditChange(entry: OrgAuditEntry): string {
  const show = (value: unknown) =>
    typeof value === 'string' ? (AUDIT_VALUE_NAMES[value] ?? value) : String(value)
  const parts: string[] = []
  for (const key of AUDIT_VALUE_KEYS) {
    const before = entry.before?.[key]
    const after = entry.after?.[key]
    const plain = (v: unknown) => typeof v === 'string' || typeof v === 'number'
    if (plain(after) && plain(before) && before !== after) {
      parts.push(`${show(before)} to ${show(after)}`)
    } else if (plain(after) && before === undefined && key === 'role') {
      parts.push(`as ${show(after)}`)
    }
  }
  return parts.length ? `<span class="muted"> · ${e(parts.join(', '))}</span>` : ''
}

function auditRows(entries: OrgAuditEntry[], now: number): string {
  return entries
    .map((entry) => {
      const who =
        entry.actorType === 'staff'
          ? `<span class="pill warn">OctoTEK staff</span>${e(entry.actorEmail ?? '')}`
          : entry.actorType === 'system'
            ? '<span class="muted">System</span>'
            : e(entry.actorEmail ?? 'Unknown')
      const about =
        entry.targetLabel && entry.targetType !== 'org' && !AUDIT_SELF_ACTIONS.has(entry.action)
          ? ` ${e(entry.targetLabel)}`
          : ''
      return `<tr><td>${when(entry.at, now)}</td><td>${who}</td><td class="wrap">${e(AUDIT_NAMES[entry.action] ?? entry.action)}${about}${auditChange(entry)}</td></tr>`
    })
    .join('')
}

const STAFF_ROLES: OrgRole[] = ['admin', 'member', 'guest']

function memberControls(base: string, member: OrgMember): string {
  if (member.role === 'owner') {
    return '<span class="muted" title="Owners can only be changed by the organization\'s own owners.">Protected</span>'
  }
  if (member.status === 'removed') {
    return '<span class="muted" title="Invite them again to bring them back.">Removed</span>'
  }
  const action = `${base}/members/${encodeURIComponent(member.userId)}`
  const roles = STAFF_ROLES.map(
    (role) =>
      `<option value="${role}"${role === member.role ? ' selected' : ''}>${ROLE_NAMES[role]}</option>`
  ).join('')
  const statusForm = (status: MemberStatus, label: string, danger = false) =>
    `<form method="post" action="${action}/status"><input type="hidden" name="status" value="${status}"><button class="btn${danger ? ' danger' : ''}" type="submit">${label}</button></form>`
  return `<details class="act"><summary>Manage</summary><div class="act-body">
<form method="post" action="${action}/role"><select name="role" aria-label="Role for ${e(member.email)}">${roles}</select><button class="btn" type="submit">Save role</button></form>
${member.status === 'suspended' ? statusForm('active', 'Reactivate') : statusForm('suspended', 'Suspend')}
<details class="act"><summary>Remove</summary><div class="act-body"><span class="muted">Ends access now and frees the seat.</span>${statusForm('removed', 'Remove from organization', true)}</div></details>
</div></details>`
}

function membersSection(base: string, org: StaffOrgDetail, now: number): string {
  const acting = org.supportGrant !== null
  const members = [...org.roster.members].sort(
    (a, b) =>
      Number(b.isPrimaryOwner) - Number(a.isPrimaryOwner) ||
      ROLE_RANK[b.role] - ROLE_RANK[a.role] ||
      (a.name ?? a.email).localeCompare(b.name ?? b.email)
  )
  const invites = org.roster.invites
  const memberRows = members
    .map(
      (member) =>
        `<tr><td class="clip person" title="${e(member.email)}"><strong>${e(member.name || member.email)}</strong>${member.name ? `<div class="muted">${e(member.email)}</div>` : ''}</td><td>${e(ROLE_NAMES[member.role] ?? member.role)}${member.isPrimaryOwner ? ' <span class="pill">Primary</span>' : ''}</td>
<td>${member.status === 'active' ? 'Active' : `<span class="pill warn">${e(MEMBER_STATUS_NAMES[member.status] ?? member.status)}</span>`}</td><td>${when(member.joinedAt, now)}</td>${acting ? `<td>${memberControls(base, member)}</td>` : ''}</tr>`
    )
    .join('')
  const inviteRows = invites
    .map(
      (invite: OrgInvite) =>
        `<tr><td class="clip person" title="${e(invite.email)}"><strong>${e(invite.email)}</strong><div class="muted">${invite.invitedByStaff ? 'Invited by OctoTEK staff' : 'Invited'}${invite.invitedByEmail ? ` ${invite.invitedByStaff ? '(' : 'by '}${e(invite.invitedByEmail)}${invite.invitedByStaff ? ')' : ''}` : ''}</div></td><td>${e(ROLE_NAMES[invite.role] ?? invite.role)}</td><td>${when(invite.lastSentAt, now)}</td><td>${when(invite.expiresAt, now)}</td></tr>`
    )
    .join('')
  const roleOptions = STAFF_ROLES.map(
    (role) =>
      `<option value="${role}"${role === 'member' ? ' selected' : ''}>${ROLE_NAMES[role]}</option>`
  ).join('')
  const actingPanel = acting
    ? `<div class="acting"><strong>Acting as OctoTEK Support</strong>Everything here is recorded in the organization's audit log.
<form class="inline" method="post" action="${base}/members/invite">
<div class="field"><label for="invite-email">Invite a member</label><input id="invite-email" name="email" type="email" maxlength="254" required autocomplete="off" placeholder="name@company.com"></div>
<div class="field"><label for="invite-role">Role</label><select id="invite-role" name="role">${roleOptions}</select></div>
<button class="primary" type="submit">Send invite</button></form></div>`
    : ''
  const total = org.seats.members + org.seats.guests
  return `<section class="sec"><h2>Members<span class="count">${acting ? members.length : total}</span></h2>${actingPanel}
<div class="panel${acting ? ' open' : ''}">${
    !acting && total > 0
      ? '<div class="empty">Names, invites and the audit log stay hidden until the organization turns on support access.</div>'
      : members.length
        ? `<table class="tight"><thead><tr><th>Person</th><th>Role</th><th>Status</th><th>Joined</th>${acting ? '<th>Actions</th>' : ''}</tr></thead><tbody>${memberRows}</tbody></table>`
        : '<div class="empty">Nobody has joined yet.</div>'
  }</div></section>
<section class="sec"><h2>Pending invites<span class="count">${invites.length}</span></h2>
<div class="panel">${
    invites.length
      ? `<table class="tight"><thead><tr><th>Email</th><th>Role</th><th>Last sent</th><th>Expires</th></tr></thead><tbody>${inviteRows}</tbody></table>`
      : '<div class="empty">No pending invites.</div>'
  }</div></section>`
}

function ownerSection(base: string, org: StaffOrgDetail): string {
  if (org.primaryOwnerEmail) {
    return `<section class="sec"><h2>Owner</h2><div class="box"><p class="owner"><span class="muted">Primary owner</span><strong>${e(org.primaryOwnerEmail)}</strong></p>
<p class="note">Only the primary owner can hand over primary ownership, from the organization's own settings.</p></div></section>`
  }
  const pending = org.pendingOwnerEmail
  return `<section class="sec"><h2>Owner</h2><div class="box">
<p>${pending ? `Owner invite pending: <strong>${e(pending)}</strong>` : 'This organization has no owner and no pending owner invite.'}</p>
<form class="form" method="post" action="${base}/owner-invite">
${field({ id: 'owner-email', name: 'email', label: 'Send a new owner invite', type: 'email', value: pending ?? '', hint: 'Replaces any earlier owner invite: the old link stops working.', attrs: 'maxlength="254" required autocomplete="off"' })}
<div class="actions"><button class="primary" type="submit">Send owner invite</button></div></form></div></section>`
}

function supportSection(org: StaffOrgDetail): string {
  const grant = org.supportGrant
  const body = grant
    ? `<p><span class="pill warn">On</span>until ${e(stamp(grant.expiresAt))}</p>
<dl class="kv"><dt>Turned on by</dt><dd>${e(grant.grantedByEmail)}</dd><dt>Reason</dt><dd>${grant.reason ? e(grant.reason) : '<span class="muted">None given</span>'}</dd><dt>Started</dt><dd>${e(stamp(grant.startsAt))}</dd></dl>
<p class="note">While it is on you can invite, change and remove members for this organization.</p>`
    : `<p><span class="pill">Off</span></p><p class="muted">This organization has not turned on support access. You can see names and numbers only.</p>`
  return `<section class="sec"><h2>Support access</h2><div class="box">${body}</div></section>`
}

type StatusAction = 'suspend' | 'reactivate' | 'delete'

const STATUS_ACTIONS: Record<
  StatusAction,
  { status: OrgStatus; label: string; title: string; does: string; typed: boolean }
> = {
  suspend: {
    status: 'suspended',
    label: 'Suspend',
    title: 'Suspend this organization',
    does: 'Freezes the organization: nothing can be changed and nobody new can join until you reactivate it. Members can still see the member list, and admins can still end support access. Nothing is deleted.',
    typed: true
  },
  reactivate: {
    status: 'active',
    label: 'Reactivate',
    title: 'Reactivate this organization',
    does: 'Members can use the organization workspace again. A scheduled deletion is canceled.',
    typed: false
  },
  delete: {
    status: 'scheduled_deletion',
    label: 'Schedule for deletion',
    title: 'Schedule this organization for deletion',
    does: 'Freezes the organization now and marks it for deletion 30 days from now. Nothing is deleted automatically yet: the removal itself is done by hand. Reactivate it to cancel.',
    typed: true
  }
}

export function statusActionOf(value: string): StatusAction | null {
  return value === 'suspend' || value === 'reactivate' || value === 'delete' ? value : null
}

export const statusActionTarget = (action: StatusAction) => STATUS_ACTIONS[action]

function statusSection(base: string, org: StaffOrgDetail): string {
  const actions: StatusAction[] =
    org.status === 'active'
      ? ['suspend', 'delete']
      : org.status === 'suspended'
        ? ['reactivate', 'delete']
        : ['reactivate']
  return `<section class="sec"><h2>Status</h2><div class="box danger"><p>${statusPill(org.status)}</p>
<div class="status-list">${actions
    .map((action) => {
      const a = STATUS_ACTIONS[action]
      return `<div><p>${e(a.does)}</p><a class="btn${a.typed ? ' danger' : ''}" href="${base}/status/${action}">${e(a.label)}</a></div>`
    })
    .join('')}</div></div></section>`
}

function outsideSection(base: string, outside: StaffOutsideState, now: number): string {
  const { staffOn, connections } = outside
  const button = (value: '1' | '0' | 'close', label: string, primary = true) =>
    `<form method="post" action="${base}/outside"><input type="hidden" name="on" value="${value}"><button${primary ? ' class="primary"' : ' class="btn quiet"'} type="submit">${label}</button></form>`
  const asked = outside.requestedAt
    ? `<p><strong>Requested</strong>${outside.requestedBy ? ` by ${e(outside.requestedBy)}` : ''} · ${when(outside.requestedAt, now)}</p>${outside.requestNote ? `<p>They wrote: ${e(outside.requestNote)}</p>` : ''}`
    : ''
  const changed = outside.changedAt
    ? `<p class="muted">Last changed${outside.changedBy ? ` by ${e(outside.changedBy)}` : ''} · ${when(outside.changedAt, now)}</p>`
    : ''
  const state = staffOn
    ? `<p>${outside.orgOn ? 'Members can connect their own Claude or ChatGPT to read Knowledge.' : 'Allowed here, but switched off in the organization. An owner or admin switches it on under AI access in their console.'} ${count(connections)} ${connections === 1 ? 'app is' : 'apps are'} connected.</p>`
    : '<p>Members use Knowledge in the app only. Once you allow it, an owner or admin chooses what stays out and switches it on. Members can then connect their own Claude or ChatGPT to read it.</p>'
  const actions = staffOn
    ? `<details class="act"><summary>Stop access</summary><div class="act-body" style="left:0;right:auto"><span class="muted">This ends every connection at once. If you allow it again, an owner or admin has to switch it on, and people have to connect again.</span>${button('0', 'Yes, stop access')}</div></details>`
    : `<div class="actions">${button('1', 'Allow access')}${asked ? button('close', 'Close the request', false) : ''}</div>`
  return `<section class="sec" id="outside"><h2>Outside AI apps ${staffOn ? '<span class="pill ok">Allowed</span>' : '<span class="pill">Off</span>'}</h2><div class="box">${asked}${state}${changed}${actions}</div></section>`
}

export function companyPage(args: {
  viewer: Viewer
  org: StaffOrgDetail
  plans: PlanSummary[]
  now: number
  flash?: string
  error?: string
  invite?: InviteNotice
  outside?: StaffOutsideState | null
}): string {
  const { org, now } = args
  const base = `/companies/${encodeURIComponent(org.id)}`
  const seats = org.seats
  // An organization can sit on a plan that is no longer offered: keep it selectable so saving seats works.
  const plans = args.plans.some((plan) => plan.key === org.planKey)
    ? planOptions(args.plans)
    : [{ value: org.planKey, label: org.planName }, ...planOptions(args.plans)]
  const stat = (value: number, label: string) =>
    `<div><b>${count(value)}</b><span>${label}</span></div>`
  return page(
    args.viewer,
    org.name,
    `<p class="crumb"><a href="/companies">Organizations</a> / ${e(org.name)}</p>
<div class="titlerow"><h1>${e(org.name)}</h1>${statusPill(org.status)}<span class="pill">${e(org.planName)}</span></div>
<p class="sub"><span class="mono">/company/${e(org.slug)}</span> · Created ${when(org.createdAt, now)}</p>
${args.flash ? `<div class="flash" role="status">${e(args.flash)}</div>` : ''}${args.invite ? inviteNotice(args.invite) : ''}${args.error ? `<div class="error" role="alert">${e(args.error)}</div>` : ''}
<div class="box seats"><div><div class="use"><b>${count(seats.used)}</b>of ${count(seats.limit)} seats in use</div>${meter(seats.used, seats.limit, true)}</div>
<div class="seatgrid">${stat(seats.limit, 'Seat limit')}${stat(seats.members, 'Members')}${stat(seats.pendingInvites, 'Pending invites')}${stat(seats.available, 'Available')}${stat(seats.guests, 'Guests')}</div></div>
<div class="split"><div>
${membersSection(base, org, now)}
<section class="sec"><h2>Recent activity</h2><div class="panel">${
      org.recentAudit.length
        ? `<table class="tight"><thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead><tbody>${auditRows(org.recentAudit.slice(0, 20), now)}</tbody></table>`
        : '<div class="empty">Nothing yet.</div>'
    }</div><p class="note">${org.supportGrant ? "The last 20 entries of the organization's own audit log." : 'Only what OctoTEK staff did. The rest shows while support access is on.'} Opening this page is recorded in the portal audit log.</p></section>
</div><div>
<section class="sec"><h2>Plan and seats</h2><form class="box form" method="post" action="${base}/plan">
${selectField({ id: 'plan', name: 'plan', label: 'Plan', value: org.planKey, options: plans })}
${field({ id: 'seat-limit', name: 'seats', label: 'Seat limit', type: 'number', value: count(seats.limit), hint: seats.used > 0 ? `${count(seats.used)} in use, so the limit cannot go below ${count(seats.used)}.` : 'No seats are in use yet.', attrs: `min="${Math.max(1, seats.used)}" max="100000" step="1" inputmode="numeric" required` })}
<div class="actions"><button class="primary" type="submit">Save plan and seats</button></div></form></section>
<section class="sec"><h2>Details</h2><form class="box form" method="post" action="${base}/details">
${field({ id: 'name', name: 'name', label: 'Organization name', value: org.name, attrs: 'maxlength="80" required autocomplete="off"' })}
${field({ id: 'billing', name: 'billing_email', label: 'Billing email', type: 'email', value: org.billingEmail ?? '', optional: true, attrs: 'maxlength="254" autocomplete="off"' })}
${textArea({ id: 'notes', name: 'notes', label: 'Staff note', value: org.notes ?? '', optional: true, hint: 'Only OctoTEK staff see this.', attrs: 'maxlength="2000"' })}
<div class="actions"><button class="primary" type="submit">Save details</button></div></form></section>
${ownerSection(base, org)}
${supportSection(org)}
${args.outside ? outsideSection(base, args.outside, now) : ''}
${statusSection(base, org)}
</div></div>`
  )
}

// ---- confirmation and not found ----

export function statusConfirmPage(args: {
  viewer: Viewer
  org: StaffOrgDetail
  action: StatusAction
  error?: string
}): string {
  const { org } = args
  const a = STATUS_ACTIONS[args.action]
  const base = `/companies/${encodeURIComponent(org.id)}`
  return page(
    args.viewer,
    `${a.label} ${org.name}`,
    `<p class="crumb"><a href="/companies">Organizations</a> / <a href="${base}">${e(org.name)}</a> / ${e(a.label)}</p>
<h1>${e(a.title)}</h1><p class="sub">${e(org.name)} · ${count(org.members)} ${org.members === 1 ? 'member' : 'members'}</p>
<div class="narrow">${errorBox(args.error)}
<form class="box form${a.typed ? ' danger' : ''}" method="post" action="${base}/status">
<input type="hidden" name="status" value="${a.status}">
<p>${e(a.does)}</p>
${
  a.typed
    ? field({
        id: 'confirm',
        name: 'confirm',
        label: `Type ${org.slug} to confirm`,
        hint: "This is the organization's web address part.",
        attrs: 'required autocomplete="off" autocapitalize="none" spellcheck="false" autofocus'
      })
    : ''
}
<div class="actions"><button class="primary" type="submit">${e(a.label)}</button><a class="btn quiet" href="${base}">Cancel</a></div>
</form></div>`
  )
}

export function companyMissingPage(viewer: Viewer): string {
  return page(
    viewer,
    'Organization not found',
    `<p class="crumb"><a href="/companies">Organizations</a></p>
<h1>Organization not found</h1><p class="sub">That organization does not exist, or the page address is wrong.</p>
<a class="btn" href="/companies">Back to organizations</a>`
  )
}
