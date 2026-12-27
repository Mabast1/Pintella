// HTML for the organization console (/company, /join): what client organizations see. Server-rendered,
// one stylesheet, one small script (copy button).
import { createHash } from 'node:crypto'
import type { OAuthProvider } from '../config'
import { OCTOPUS_PATH } from '../logo'
import { escapeHtml as e } from '../pages'
import { PRODUCT_NAME } from '../product-name'
import { knowledgeAuditSentence } from './knowledge-audit'
import {
  ORG_ROLES,
  ROLE_RANK,
  type InvitePreview,
  type MemberStatus,
  type OrgAuditEntry,
  type OrgDetail,
  type OrgErrorCode,
  type OrgInvite,
  type OrgMember,
  type OrgRole,
  type OrgRoster,
  type OrgSummary,
  type SupportGrant
} from './types'
import { EMAIL_MAX, ORG_NAME_MAX, SUPPORT_REASON_MAX } from './validate'

const COPY_SCRIPT = `document.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-copy]')
  if (!button || !navigator.clipboard) return
  navigator.clipboard.writeText(button.dataset.copy).then(() => {
    const label = button.textContent
    button.textContent = 'Copied'
    setTimeout(() => { button.textContent = label }, 1500)
  })
})`
const COPY_SCRIPT_HASH = `sha256-${createHash('sha256').update(COPY_SCRIPT).digest('base64')}`

export const COMPANY_CSP = `default-src 'none'; style-src 'unsafe-inline'; img-src data:; script-src '${COPY_SCRIPT_HASH}'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`

/** One sentence for every refusal, in words an organization admin can act on. */
export const ERROR_TEXT: Record<OrgErrorCode, string> = {
  not_signed_in: 'Your session ended. Sign in again.',
  org_not_found: 'We could not find that organization.',
  forbidden: 'Only owners and admins can do that.',
  org_suspended: 'This organization is suspended, so nothing can be changed. Contact OctoTEK.',
  seat_limit_reached: 'All seats are in use. Contact OctoTEK to add seats.',
  seats_below_usage: 'That is fewer seats than are in use right now.',
  already_member: 'That person is already a member of this organization.',
  already_invited: 'That person already has a pending invite. Resend it instead.',
  invite_not_found: 'That invite is no longer pending. It may have been accepted or revoked.',
  invite_email_mismatch: 'This invite was sent to a different email address.',
  member_not_found: 'That person is no longer a member of this organization.',
  role_not_allowed: 'You cannot give or change a role above your own.',
  last_owner: 'An organization needs at least one owner. Make someone else an owner first.',
  primary_owner_protected:
    'The primary owner cannot be changed or removed. Transfer primary ownership first.',
  personal_org: 'A Personal space has no members to manage.',
  slug_taken: 'That web address is already in use.',
  support_access_required: 'OctoTEK Support access is off for this organization.',
  group_not_found: 'That group no longer exists.',
  name_taken: 'Another group already has that name. Pick a different one.',
  limit_reached:
    'That is over the limit of 200 groups in an organization or 1,000 people in a group.',
  outside_off: 'Outside AI apps are off for this organization.',
  outside_blocked: 'An owner or admin has ended your access from outside AI apps.',
  app_not_allowed: 'This organization does not allow that kind of app.',
  connection_not_found: 'That app was already disconnected.',
  sign_in_not_found: 'That took too long. Start again from the AI app.',
  item_not_found: 'That department or file no longer exists.',
  invalid_request: 'Something in that form was not valid. Check it and try again.',
  rate_limited: 'Too many requests. Wait a minute and try again.'
}

const STYLE = `
:root { color-scheme: dark light; --pink: #F24E6E; --btn: #CF3355; --btn-hover: #B92A4A; --accent-text: #F98FA5;
  --bg: #141117; --card: #1E1A23; --raised: #262129; --line: rgba(246, 237, 230, 0.10); --line-strong: rgba(246, 237, 230, 0.20);
  --muted: rgba(246, 237, 230, 0.66); --field: rgba(246, 237, 230, 0.05); --text: #F6EDE6;
  --ok: #5FD39A; --ok-bg: rgba(95, 211, 154, 0.12); --warn: #F2B866; --warn-bg: rgba(242, 184, 102, 0.12);
  --bad: #F98FA5; --bad-bg: rgba(242, 78, 110, 0.13); --pending: rgba(242, 78, 110, 0.42); --track: rgba(246, 237, 230, 0.10);
  --shadow: 0 1px 2px rgba(0, 0, 0, 0.3); }
@media (prefers-color-scheme: light) {
  :root { --accent-text: #B4254A; --bg: #FAF5F0; --card: #FFFFFF; --raised: #FBF7F3; --line: rgba(42, 37, 48, 0.11);
    --line-strong: rgba(42, 37, 48, 0.24); --muted: rgba(42, 37, 48, 0.68); --field: rgba(42, 37, 48, 0.035); --text: #2A2530;
    --ok: #17734A; --ok-bg: rgba(30, 142, 87, 0.10); --warn: #8A5200; --warn-bg: rgba(214, 138, 20, 0.13);
    --bad: #A81F40; --bad-bg: rgba(242, 78, 110, 0.10); --pending: rgba(242, 78, 110, 0.40); --track: rgba(42, 37, 48, 0.09);
    --shadow: 0 1px 2px rgba(42, 37, 48, 0.06); }
}
* { box-sizing: border-box; }
html { background: var(--bg); }
body { margin: 0; min-height: 100vh; display: flex; flex-direction: column; color: var(--text); background: var(--bg);
  font: 14px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, system-ui, sans-serif; -webkit-font-smoothing: antialiased; }
a { color: inherit; }
a:focus-visible, button:focus-visible, summary:focus-visible, select:focus-visible, input:focus-visible, textarea:focus-visible {
  outline: 2px solid var(--pink); outline-offset: 2px; }
.skip { position: absolute; left: -9999px; }
.skip:focus { left: 16px; top: 12px; z-index: 5; background: var(--card); padding: 8px 12px; border-radius: 8px; }

/* Header */
.top { background: var(--card); border-bottom: 1px solid var(--line); position: sticky; top: 0; z-index: 2; }
.bar { max-width: 1040px; margin: 0 auto; padding: 14px 24px 0; display: flex; align-items: center; gap: 12px; min-height: 56px; }
.top.plain .bar { padding-bottom: 14px; }
.brand { display: inline-flex; align-items: center; gap: 9px; font-weight: 700; font-size: 16px; letter-spacing: -0.02em;
  text-decoration: none; flex: none; border-radius: 6px; }
.brand svg { width: 19px; height: 20px; flex: none; }
.sep { color: var(--line-strong); font-size: 20px; font-weight: 300; flex: none; }
.org { font-weight: 600; font-size: 15px; text-decoration: none; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; border-radius: 6px; }
.who { margin-left: auto; display: flex; align-items: center; gap: 14px; color: var(--muted); font-size: 13px; min-width: 0; }
.who .me { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 260px; }
.who form { margin: 0; flex: none; }
.link { background: none; border: 0; color: inherit; font: inherit; cursor: pointer; padding: 0; text-decoration: underline;
  text-underline-offset: 2px; border-radius: 4px; }
.link:hover { color: var(--text); }
.tabs { max-width: 1040px; margin: 0 auto; padding: 6px 16px 0; display: flex; gap: 2px; overflow-x: auto; scrollbar-width: none; }
.tabs::-webkit-scrollbar { display: none; }
.tabs a { text-decoration: none; padding: 10px 10px 11px; color: var(--muted); font-weight: 500; white-space: nowrap;
  border-bottom: 2px solid transparent; border-radius: 6px 6px 0 0; }
.tabs a:hover { color: var(--text); }
.tabs a[aria-current] { color: var(--text); border-bottom-color: var(--pink); }

/* Page */
main { flex: 1; width: 100%; max-width: 1040px; margin: 0 auto; padding: 32px 24px 48px; }
main.narrow { max-width: 760px; }
.foot { max-width: 1040px; width: 100%; margin: 0 auto; padding: 0 24px 28px; color: var(--muted); font-size: 12px; }
h1 { font-size: 24px; line-height: 1.25; letter-spacing: -0.02em; margin: 0 0 4px; overflow-wrap: anywhere; }
h2 { font-size: 16px; letter-spacing: -0.01em; margin: 0 0 4px; }
h3 { font-size: 14px; margin: 0 0 4px; }
p { margin: 0; }
.sub { color: var(--muted); margin: 0 0 24px; }
.muted { color: var(--muted); }
.small { font-size: 13px; }
.head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin-bottom: 24px; }
.head .sub { margin: 0; }
.section { margin-top: 36px; }
.section > h2 { margin-bottom: 12px; }
.section > h2 .count { color: var(--muted); font-weight: 500; margin-left: 6px; }
.back { display: inline-block; margin-bottom: 16px; color: var(--muted); text-decoration: none; font-size: 13px; border-radius: 4px; }
.back:hover { color: var(--text); }

.card { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 22px 24px; box-shadow: var(--shadow); }
.card + .card, .section + .card { margin-top: 16px; }
.card > p + p { margin-top: 8px; }
.card .lead { color: var(--muted); max-width: 62ch; }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 16px; margin-top: 16px; }
.grid .card + .card { margin-top: 0; }
.fact .label { color: var(--muted); font-size: 12px; font-weight: 600; letter-spacing: 0.02em; }
.fact .value { font-size: 18px; font-weight: 650; letter-spacing: -0.01em; margin: 4px 0 2px; overflow-wrap: anywhere; }
.fact .value.num { font-size: 26px; font-variant-numeric: tabular-nums; }
.fact p.small { color: var(--muted); }
.fact a { color: var(--accent-text); text-underline-offset: 2px; }

/* Seat meter */
.seats-top { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.seats-top .big { font-size: 28px; font-weight: 700; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
.seats-top .big span { font-size: 15px; font-weight: 500; color: var(--muted); letter-spacing: 0; }
.meter { display: flex; gap: 2px; height: 10px; margin: 14px 0 14px; }
.meter i { display: block; min-width: 4px; border-radius: 2px; }
.meter i:first-child { border-radius: 5px 2px 2px 5px; }
.meter i:last-child { border-radius: 2px 5px 5px 2px; }
.meter i:only-child { border-radius: 5px; }
.seg-m { background: var(--pink); }
.seg-p { background: var(--pending); }
.seg-a { background: var(--track); }
.legend { display: flex; flex-wrap: wrap; gap: 8px 28px; list-style: none; margin: 0; padding: 0; color: var(--muted); font-size: 13px; }
.legend li { display: flex; align-items: center; gap: 8px; }
.legend b { color: var(--text); font-variant-numeric: tabular-nums; }
.legend i { width: 10px; height: 10px; border-radius: 3px; flex: none; }
.legend i.seg-a { box-shadow: inset 0 0 0 1px var(--line-strong); }

/* Notices */
.banner, .flash { border-radius: 12px; padding: 12px 16px; margin-bottom: 24px; border: 1px solid; }
.banner { background: var(--warn-bg); border-color: color-mix(in srgb, var(--warn) 45%, transparent); }
.banner strong { color: var(--warn); }
.flash.ok { background: var(--ok-bg); border-color: color-mix(in srgb, var(--ok) 40%, transparent); }
.flash.err { background: var(--bad-bg); border-color: color-mix(in srgb, var(--bad) 40%, transparent); }
.flash.err strong, .error strong { color: var(--bad); }
.note { background: var(--field); border: 1px solid var(--line); border-radius: 12px; padding: 14px 16px; }
.note strong { display: block; margin-bottom: 2px; }
.empty { padding: 28px 24px; text-align: center; color: var(--muted); }
.empty strong { display: block; color: var(--text); font-size: 15px; margin-bottom: 4px; }
.once h2 { margin-bottom: 4px; }
.once .share { display: flex; gap: 8px; margin: 14px 0 10px; }
.once .share input { flex: 1; min-width: 0; font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace; font-size: 12.5px; }

/* Forms */
label, .label { display: block; font-size: 13px; font-weight: 600; margin-bottom: 6px; }
input, select, textarea { height: 40px; padding: 0 12px; border-radius: 10px; border: 1px solid var(--line-strong); font: inherit;
  background: var(--field); color: inherit; width: 100%; }
textarea { height: auto; min-height: 76px; padding: 10px 12px; resize: vertical; }
select { appearance: none; -webkit-appearance: none; padding-right: 34px; cursor: pointer;
  background-image: linear-gradient(45deg, transparent 50%, currentColor 50%), linear-gradient(135deg, currentColor 50%, transparent 50%);
  background-position: calc(100% - 18px) 17px, calc(100% - 13px) 17px; background-size: 5px 5px; background-repeat: no-repeat; }
select option { background: var(--card); color: var(--text); }
input:focus, select:focus, textarea:focus { outline: none; border-color: var(--pink); box-shadow: 0 0 0 3px rgba(242, 78, 110, 0.22); }
input[readonly] { color: var(--muted); }
.hint { color: var(--muted); font-size: 13px; margin-top: 8px; }
.btn { display: inline-flex; align-items: center; justify-content: center; height: 40px; padding: 0 16px; border-radius: 10px;
  border: 1px solid var(--line-strong); background: transparent; color: var(--text); font: inherit; font-weight: 600; cursor: pointer;
  text-decoration: none; white-space: nowrap; flex: none; }
.btn:hover { background: var(--field); }
.btn.primary { background: var(--btn); border-color: var(--btn); color: #fff; }
.btn.primary:hover { background: var(--btn-hover); border-color: var(--btn-hover); }
.btn.danger { color: var(--bad); border-color: color-mix(in srgb, var(--bad) 50%, transparent); }
.btn.danger:hover { background: var(--bad-bg); }
.btn.sm { height: 32px; padding: 0 12px; font-size: 13px; border-radius: 8px; font-weight: 500; }
.row { display: flex; gap: 12px; align-items: flex-end; flex-wrap: wrap; }
.row > .f { flex: 1 1 220px; min-width: 0; }
.row > .f.role { flex: 0 1 170px; }
.picks { list-style: none; margin: 0 0 16px; padding: 0; max-height: 320px; overflow: auto; border: 1px solid var(--line); border-radius: 12px; }
.picks li + li { border-top: 1px solid var(--line); }
.picks label { display: flex; align-items: center; gap: 10px; margin: 0; padding: 10px 14px; font-weight: 500; cursor: pointer; overflow-wrap: anywhere; }
.picks input { flex: none; width: 16px; height: 16px; padding: 0; accent-color: var(--pink); }
.stack { display: grid; gap: 16px; max-width: 520px; }
.setting { display: flex; gap: 24px; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; }
.setting > div:first-child { flex: 1 1 320px; min-width: 0; }
.setting .lead { margin-top: 2px; }
form.inline { display: inline; margin: 0; }
details.confirm > summary { list-style: none; display: inline-flex; }
details.confirm > summary::-webkit-details-marker { display: none; }
details.confirm > summary .shut { display: none; }
details.confirm[open] > summary { border-color: transparent; color: var(--muted); font-weight: 500; height: 28px; padding: 0 4px; margin-bottom: 6px; }
details.confirm[open] > summary .ask-for { display: none; }
details.confirm[open] > summary .shut { display: inline; }
details.confirm .ask { background: var(--field); border: 1px solid var(--line); border-radius: 12px; padding: 14px 16px; max-width: 520px; }
details.confirm .ask p { margin-bottom: 12px; }
details.confirm .ask .row { align-items: center; }
td details.confirm .ask { display: inline-block; padding: 0; border: 0; background: none; vertical-align: middle; }
td details.confirm .ask form { display: inline; }
td details.confirm[open] > summary { margin: 0 4px 0 0; height: 32px; vertical-align: middle; }
td details.confirm[open]::details-content { display: inline; }
td.act:has(details[open]) > form.inline { display: none; }
dl.kv { display: grid; grid-template-columns: max-content 1fr; gap: 6px 20px; margin: 14px 0 16px; }
dl.kv dt { color: var(--muted); }
dl.kv dd { margin: 0; overflow-wrap: anywhere; }

/* Tables */
.panel { background: var(--card); border: 1px solid var(--line); border-radius: 14px; overflow-x: auto; box-shadow: var(--shadow); }
table { width: 100%; border-collapse: collapse; }
th, td { text-align: left; padding: 12px 14px; border-bottom: 1px solid var(--line); vertical-align: middle; }
th { font-size: 12px; font-weight: 600; color: var(--muted); white-space: nowrap; padding-top: 10px; padding-bottom: 10px; }
td { white-space: nowrap; }
td.trunc { max-width: 236px; overflow: hidden; text-overflow: ellipsis; }
tr:last-child td { border-bottom: 0; }
td.act, th.act { text-align: right; }
td.act > * + * { margin-left: 6px; }
td.act details.confirm { display: inline-block; vertical-align: middle; }
.person { display: flex; align-items: center; gap: 12px; min-width: 0; }
.person .nm { font-weight: 600; overflow: hidden; text-overflow: ellipsis; }
.avatar { width: 32px; height: 32px; border-radius: 50%; display: grid; place-items: center; font-size: 12px; font-weight: 700; flex: none;
  background: var(--field); border: 1px solid var(--line); color: var(--muted); letter-spacing: 0.02em; }
.avatar.lg { width: 52px; height: 52px; font-size: 18px; }
.pill { display: inline-block; font-size: 12px; font-weight: 600; line-height: 20px; padding: 0 9px; border-radius: 999px;
  background: var(--field); border: 1px solid var(--line); white-space: nowrap; vertical-align: middle; }
.pill.ok { color: var(--ok); background: var(--ok-bg); border-color: transparent; }
.pill.warn { color: var(--warn); background: var(--warn-bg); border-color: transparent; }
.pill.brand { color: var(--accent-text); background: var(--bad-bg); border-color: transparent; }
.pill.quiet { color: var(--muted); font-weight: 500; }
.tag { margin-left: 8px; }
time { font-variant-numeric: tabular-nums; }

/* Audit log */
.log { list-style: none; margin: 0; padding: 0; }
.log li { display: flex; gap: 16px; justify-content: space-between; align-items: baseline; padding: 14px 20px; border-bottom: 1px solid var(--line); }
.log li:last-child { border-bottom: 0; }
.log .what { min-width: 0; overflow-wrap: anywhere; }
.log .what .pill { margin-right: 6px; }
.log .when { color: var(--muted); font-size: 13px; text-align: right; flex: none; }
.log .when span { display: block; font-size: 12px; opacity: 0.85; }
.pager { display: flex; gap: 12px; margin-top: 16px; }

/* Sign-in, invite and message pages */
.center { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 24px; padding: 40px 16px; }
.center .brand { font-size: 21px; }
.center .brand svg { width: 25px; height: 26px; }
.box { flex: none; width: min(440px, 100%); background: var(--card); border: 1px solid var(--line); border-radius: 18px; padding: 32px;
  box-shadow: 0 18px 50px rgba(0, 0, 0, 0.18); }
.box h1 { margin-bottom: 8px; }
.box > p { color: var(--muted); margin-bottom: 20px; }
.box > p strong { color: var(--text); overflow-wrap: anywhere; }
.box input { height: 46px; }
.box .btn { width: 100%; height: 46px; margin-top: 16px; }
.box .alt { margin-top: 18px; text-align: center; font-size: 13px; color: var(--muted); }
.box .alt a, .box .alt .link { color: var(--muted); }
.code { text-align: center; letter-spacing: 8px; font-size: 22px; font-weight: 700; font-variant-numeric: tabular-nums; }
.error { background: var(--bad-bg); border: 1px solid color-mix(in srgb, var(--bad) 40%, transparent); padding: 10px 12px;
  border-radius: 10px; margin-bottom: 16px; }
.divider { display: flex; align-items: center; gap: 12px; margin: 20px 0 4px; font-size: 12px; color: var(--muted); }
.divider::before, .divider::after { content: ""; flex: 1; height: 1px; background: var(--line); }
.provider { gap: 10px; font-weight: 500; margin-top: 10px !important; }
.provider svg { width: 18px; height: 18px; flex: none; }
.invite-facts { margin: 0 0 4px; padding: 14px 16px; background: var(--field); border: 1px solid var(--line); border-radius: 12px;
  display: grid; grid-template-columns: max-content 1fr; gap: 6px 16px; }
.invite-facts dt { color: var(--muted); }
.invite-facts dd { margin: 0; overflow-wrap: anywhere; font-weight: 500; }
.choices { list-style: none; margin: 0; padding: 0; }
.choices li + li { border-top: 1px solid var(--line); }
.choices a { display: flex; align-items: center; gap: 14px; padding: 16px 20px; text-decoration: none; }
.choices a:hover { background: var(--field); }
.choices .nm { font-weight: 600; flex: 1; min-width: 0; overflow-wrap: anywhere; }
.choices .go { color: var(--muted); }
.center .foot { padding: 0; width: auto; }

@media (max-width: 640px) {
  .bar { padding: 12px 16px 0; }
  .who .me { display: none; }
  .tabs { padding: 4px 8px 0; }
  main { padding: 24px 16px 40px; }
  .foot { padding: 0 16px 24px; }
  .card { padding: 18px; }
  .box { padding: 26px 22px; }
  table.cards thead { position: absolute; left: -9999px; }
  table.cards, table.cards tbody, table.cards tr, table.cards td { display: block; width: 100%; }
  table.cards tr { padding: 14px 16px; border-bottom: 1px solid var(--line); }
  table.cards tr:last-child { border-bottom: 0; }
  table.cards td { padding: 3px 0; border: 0; white-space: normal; overflow-wrap: anywhere; display: flex; gap: 12px; align-items: center; }
  table.cards td[data-l]::before { content: attr(data-l); color: var(--muted); font-size: 12px; flex: 0 0 84px; }
  table.cards td.trunc { max-width: none; }
  table.cards td.main { padding-bottom: 8px; }
  table.cards td.under { padding: 0 0 8px 44px; margin-top: -10px; color: var(--muted); font-size: 13px; }
  table.cards td.under::before { display: none; }
  table.cards td.act { text-align: left; padding-top: 10px; flex-wrap: wrap; }
  table.cards td.act:empty { display: none; }
  table.cards td.act > * + * { margin-left: 0; }
  .log li { flex-direction: column; gap: 4px; padding: 14px 16px; }
  .log .when { text-align: left; }
  .log .when span { display: inline; }
  .log .when span::before { content: " · "; }
  .row > .f.role { flex: 1 1 140px; }
  .once .share { flex-direction: column; }
  .once .share input { flex: none; }
}
`

const MARK_SVG = `<svg viewBox="0 0 770 811" aria-hidden="true"><path fill="#F24E6E" fill-rule="evenodd" d="${OCTOPUS_PATH}"/></svg>`
const FAVICON = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 770 811"><path fill="#F24E6E" fill-rule="evenodd" d="${OCTOPUS_PATH}"/></svg>`)}`
const NAME = e(PRODUCT_NAME)
const FOOT = `<footer class="foot">${NAME} by OctoTEK</footer>`

function doc(title: string, body: string, head = ''): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer"><meta name="robots" content="noindex, nofollow"><title>${e(title)} · ${NAME}</title>
<link rel="icon" href="${FAVICON}">${head}
<style>${STYLE}</style></head><body>${body}<script>${COPY_SCRIPT}</script></body></html>`
}

const brand = (href: string) =>
  `<a class="brand" href="${href}">${MARK_SVG}<span>${NAME}</span></a>`

// ---- words and formatting

export const ROLE_LABEL: Record<OrgRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  member: 'Member',
  guest: 'Guest'
}
const ROLE_WORDS: Record<OrgRole, string> = {
  owner: 'an owner',
  admin: 'an admin',
  member: 'a member',
  guest: 'a guest'
}
const ROLE_ABOUT: Record<OrgRole, string> = {
  owner: 'Full control, including other owners and organization settings.',
  admin: 'Invites people and manages members and support access.',
  member: 'Works in the organization workspace. Cannot manage people.',
  guest: 'Limited access. Does not use a seat and cannot see the member list.'
}
const STATUS_LABEL: Record<MemberStatus, string> = {
  active: 'Active',
  suspended: 'Suspended',
  removed: 'Removed'
}

const roleLabel = (value: unknown): string =>
  typeof value === 'string' && Object.hasOwn(ROLE_LABEL, value)
    ? ROLE_LABEL[value as OrgRole]
    : String(value ?? 'unknown')

export const plural = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`

function day(iso: string): string {
  const at = Date.parse(iso)
  return Number.isFinite(at)
    ? new Date(at).toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC'
      })
    : ''
}

function dayTime(iso: string): string {
  const at = Date.parse(iso)
  if (!Number.isFinite(at)) return ''
  const time = new Date(at).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'UTC'
  })
  return `${day(iso)}, ${time} UTC`
}

function relative(iso: string, now: number): string {
  const at = Date.parse(iso)
  if (!Number.isFinite(at)) return ''
  const diff = now - at
  const abs = Math.abs(diff)
  const say = (count: number, unit: string) =>
    diff >= 0 ? `${plural(count, unit)} ago` : `in ${plural(count, unit)}`
  if (abs < 60_000) return diff >= 0 ? 'Just now' : 'In a moment'
  if (abs < 3_600_000) return say(Math.round(abs / 60_000), 'minute')
  if (abs < 86_400_000) return say(Math.round(abs / 3_600_000), 'hour')
  if (abs < 45 * 86_400_000) return say(Math.round(abs / 86_400_000), 'day')
  return day(iso)
}

export const when = (iso: string, now: number) =>
  `<time datetime="${e(iso)}" title="${e(dayTime(iso))}">${e(relative(iso, now))}</time>`

function initials(name: string | null, email: string): string {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean)
  const letters = words.length
    ? words.length === 1
      ? words[0].slice(0, 2)
      : words[0][0] + words[words.length - 1][0]
    : email.slice(0, 2)
  return letters.toUpperCase()
}

export const avatar = (name: string | null, email: string, large = false) =>
  `<span class="avatar${large ? ' lg' : ''}" aria-hidden="true">${e(initials(name, email))}</span>`

const errorBox = (error?: string) =>
  error ? `<div class="error" role="alert">${e(error)}</div>` : ''

export const hidden = (name: string, value: string) =>
  `<input type="hidden" name="${name}" value="${e(value)}">`

// ---- sign-in, invite and message pages

export function boxPage(title: string, inner: string, head = ''): string {
  return doc(
    title,
    `<div class="center">${brand('/company')}<main class="box">${inner}</main>${FOOT}</div>`,
    head
  )
}

const PROVIDER_LABELS: Record<OAuthProvider, string> = {
  github: 'Continue with GitHub',
  google: 'Continue with Google'
}
const PROVIDER_ICONS: Record<OAuthProvider, string> = {
  google:
    '<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>',
  github:
    '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"/></svg>'
}

export function signInPage(args: {
  next?: string | null
  error?: string
  providers?: OAuthProvider[]
  /** Set on the way in from an invite: the address is the invited one and cannot be changed. */
  fixedEmail?: string
}): string {
  const next = args.next ? hidden('next', args.next) : ''
  const query = args.next ? `?next=${encodeURIComponent(args.next)}` : ''
  const providers =
    !args.fixedEmail && args.providers?.length
      ? `<div class="divider">or</div>${args.providers
          .map(
            (provider) =>
              `<a class="btn provider" href="/company/login/${provider}${e(query)}">${PROVIDER_ICONS[provider]}<span>${PROVIDER_LABELS[provider]}</span></a>`
          )
          .join('')}`
      : ''
  const field = args.fixedEmail
    ? `<input id="email" type="email" value="${e(args.fixedEmail)}" readonly aria-describedby="email-note">
<p class="hint" id="email-note">The invite only works with this address.</p>`
    : `<input id="email" name="email" type="email" autocomplete="email" maxlength="${EMAIL_MAX}" placeholder="you@company.com" required autofocus>`
  return boxPage(
    'Sign in',
    `<h1>Sign in to ${NAME}</h1><p>${args.fixedEmail ? 'We will email a sign-in code to the invited address.' : 'Enter your work email and we will send you a sign-in code.'}</p>
${errorBox(args.error)}
<form method="post" action="/company/login">${next}
<label for="email">Email</label>
${field}
<button class="btn primary" type="submit">Email me a code</button>
</form>
${providers}
${args.fixedEmail && args.next ? `<p class="alt"><a href="${e(args.next)}">Back to the invite</a></p>` : ''}`
  )
}

export function codePage(args: { email: string; error?: string; next?: string | null }): string {
  return boxPage(
    'Enter your code',
    `<h1>Check your email</h1><p>We sent a sign-in code to <strong>${e(args.email)}</strong>. Enter it below, or open the link in the email in this browser.</p>
${errorBox(args.error)}
<form method="post" action="/company/verify">
<label for="code">Sign-in code</label>
<input id="code" class="code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6,10}" maxlength="10" required autofocus>
<button class="btn primary" type="submit">Sign in</button>
</form>
<p class="alt"><a href="${e(args.next && args.next.startsWith('/join/') ? args.next : '/company/login')}">${args.next && args.next.startsWith('/join/') ? 'Back to the invite' : 'Use a different email'}</a></p>`
  )
}

export function messagePage(
  title: string,
  message: string,
  link: { href: string; label: string } | null = {
    href: '/company',
    label: 'Go to your organization'
  }
): string {
  return boxPage(
    title,
    `<h1>${e(title)}</h1><p>${e(message)}</p>${link ? `<p class="alt"><a href="${e(link.href)}">${e(link.label)}</a></p>` : ''}`
  )
}

/** One page for unknown, used, revoked and expired links, so the link's state is not revealed. */
export function invalidInvitePage(): string {
  return messagePage(
    'This invite link is no longer valid',
    'Ask the person who invited you to send a new one.',
    null
  )
}

export function joinPage(args: {
  secret: string
  preview: InvitePreview
  /** The email of the console session, when there is one. */
  signedInAs: string | null
  error?: string
}): string {
  const { preview, signedInAs } = args
  const action = `/join/${e(args.secret)}`
  const facts = `<dl class="invite-facts"><dt>Invited email</dt><dd>${e(preview.email)}</dd><dt>Role</dt><dd>${e(ROLE_LABEL[preview.role] ?? 'Member')}</dd><dt>Expires</dt><dd>${e(day(preview.expiresAt))}</dd></dl>`
  const matches = signedInAs !== null && signedInAs === preview.email
  const step = matches
    ? `<form method="post" action="${action}"><button class="btn primary" type="submit">Accept invite</button></form>
<p class="alt">Signed in as ${e(signedInAs)}</p>`
    : signedInAs !== null
      ? `<p class="hint">You are signed in as <strong>${e(signedInAs)}</strong>, but this invite is for <strong>${e(preview.email)}</strong>.</p>
<form method="post" action="/company/sign-out">${hidden('next', `/join/${args.secret}`)}<button class="btn primary" type="submit">Sign out and use ${e(preview.email)}</button></form>`
      : `<form method="post" action="/company/login">${hidden('next', `/join/${args.secret}`)}<button class="btn primary" type="submit">Continue as ${e(preview.email)}</button></form>
<p class="alt">We will email a sign-in code to that address.</p>`
  return boxPage(
    `Join ${preview.orgName}`,
    `<h1>Join ${e(preview.orgName)}</h1><p>You have been invited to join <strong>${e(preview.orgName)}</strong> on ${NAME} as ${ROLE_WORDS[preview.role] ?? ROLE_WORDS.member}.</p>
${errorBox(args.error)}
${facts}
${step}`
  )
}

// ---- the signed-in console

export type Viewer = { id: string; email: string; name: string | null }

export type FlashView = {
  ok?: string
  error?: string
  /** A link that was just created or resent: shown this once, never stored. */
  invite?: { email: string; link: string; emailed: boolean; expiresAt: string; resent: boolean }
  /** A group name and description that were refused, put back into the form. */
  draft?: { name: string; description: string }
}

export type Frame = {
  viewer: Viewer
  org: OrgDetail
  flash: FlashView | null
  now: number
  /** Whether this service has groups; the tab is shown to owners and admins only. */
  groups?: boolean
  /** Whether outside AI apps exist on this service; the tab is not shown to guests. */
  outside?: boolean
}

type Tab = 'overview' | 'members' | 'groups' | 'ai-access' | 'settings' | 'audit'

export const isAdmin = (org: OrgSummary) => ROLE_RANK[org.role] >= ROLE_RANK.admin
export const canManage = (org: OrgSummary) => isAdmin(org) && org.status === 'active'

function userArea(viewer: Viewer): string {
  return `<div class="who"><span class="me">${e(viewer.email)}</span><form method="post" action="/company/sign-out"><button class="link" type="submit">Sign out</button></form></div>`
}

function plainShell(viewer: Viewer, title: string, body: string): string {
  return doc(
    title,
    `<a class="skip" href="#main">Skip to content</a><header class="top plain"><div class="bar">${brand('/company')}${userArea(viewer)}</div></header>
<main id="main" class="narrow">${body}</main>${FOOT}`
  )
}

function flashBox(flash: FlashView | null): string {
  if (!flash) return ''
  const parts: string[] = []
  if (flash.error) {
    parts.push(`<div class="flash err" role="alert">${e(flash.error)}</div>`)
  }
  if (flash.ok) {
    parts.push(`<div class="flash ok" role="status">${e(flash.ok)}</div>`)
  }
  if (flash.invite) {
    const i = flash.invite
    const lead = i.emailed
      ? `We emailed the invite to <strong>${e(i.email)}</strong>. You can also copy the link and send it yourself.`
      : `The invite for <strong>${e(i.email)}</strong> is ready, but the email was not sent. Copy the link and send it yourself.`
    parts.push(`<div class="card once" role="status" style="margin-bottom:24px">
<h2>${i.resent ? 'New invite link created' : i.emailed ? 'Invite sent' : 'Invite created'}</h2>
<p class="lead">${lead}</p>
<div class="share"><input type="text" readonly aria-label="Invite link" value="${e(i.link)}"><button class="btn" type="button" data-copy="${e(i.link)}">Copy link</button></div>
<p class="small muted">This link is shown only once. It works one time, only for ${e(i.email)}, until ${e(day(i.expiresAt))}.${i.resent ? ' The earlier link no longer works.' : ''}</p>
</div>`)
  }
  return parts.join('')
}

function statusBanner(org: OrgSummary): string {
  if (org.status === 'suspended') {
    return '<div class="banner" role="status"><strong>This organization is suspended.</strong> Contact OctoTEK.</div>'
  }
  if (org.status === 'scheduled_deletion') {
    return '<div class="banner" role="status"><strong>This organization is scheduled for deletion.</strong> Contact OctoTEK.</div>'
  }
  return ''
}

export function shell(frame: Frame, tab: Tab, title: string, body: string, narrow = false): string {
  const { org, viewer } = frame
  const base = `/company/${e(org.slug ?? '')}`
  const link = (id: Tab, href: string, label: string) =>
    `<a href="${href}"${tab === id ? ' aria-current="page"' : ''}>${label}</a>`
  return doc(
    `${title} · ${org.name}`,
    `<a class="skip" href="#main">Skip to content</a><header class="top"><div class="bar">${brand('/company')}<span class="sep" aria-hidden="true">/</span><a class="org" href="${base}">${e(org.name)}</a>${userArea(viewer)}</div>
<nav class="tabs" aria-label="Organization">${link('overview', base, 'Overview')}${link('members', `${base}/members`, 'Members')}${frame.groups && isAdmin(org) ? link('groups', `${base}/groups`, 'Groups') : ''}${frame.outside && org.role !== 'guest' ? link('ai-access', `${base}/ai-access`, 'AI access') : ''}${link('settings', `${base}/settings`, 'Settings')}${isAdmin(org) ? link('audit', `${base}/audit`, 'Audit log') : ''}</nav></header>
<main id="main"${narrow ? ' class="narrow"' : ''}>${statusBanner(org)}${flashBox(frame.flash)}${body}</main>${FOOT}`
  )
}

export function notFoundPage(viewer: Viewer): string {
  return plainShell(
    viewer,
    'Not found',
    `<div class="card empty"><strong>We could not find that page</strong>The organization may not exist, or you may not be a member of it. <a href="/company">Go to your organizations</a></div>`
  )
}

export function companiesPage(args: {
  viewer: Viewer
  orgs: OrgSummary[]
  flash: FlashView | null
}): string {
  const body = args.orgs.length
    ? `<h1>Your organizations</h1><p class="sub">Choose an organization to open.</p>
<div class="panel"><ul class="choices">${args.orgs
        .map(
          (org) =>
            `<li><a href="/company/${e(org.slug ?? '')}">${avatar(org.name, org.name)}<span class="nm">${e(org.name)}</span><span class="pill quiet">${e(ROLE_LABEL[org.role])}</span><span class="go" aria-hidden="true">&rsaquo;</span></a></li>`
        )
        .join('')}</ul></div>`
    : `<div class="card empty"><strong>No organization yet</strong>You are not a member of an organization on ${NAME} yet. Ask your admin for an invite.</div>`
  return plainShell(args.viewer, 'Your organizations', `${flashBox(args.flash)}${body}`)
}

function supportState(org: OrgSummary, now: number): { on: boolean; text: string } {
  const until = org.supportAccessUntil ? Date.parse(org.supportAccessUntil) : NaN
  return Number.isFinite(until) && until > now
    ? { on: true, text: `On until ${day(org.supportAccessUntil as string)}` }
    : { on: false, text: 'Off' }
}

function seatCard(org: OrgDetail): string {
  const seats = org.seats
  if (!seats) return ''
  const seg = (kind: string, count: number) =>
    count > 0 ? `<i class="seg-${kind}" style="flex:${count} 1 0"></i>` : ''
  const full = seats.available === 0
  return `<div class="card">
<div class="seats-top"><div><h2>Seats</h2><p class="muted small">${full ? `All ${seats.limit} seats are in use. Contact OctoTEK to add seats.` : `${plural(seats.available, 'seat')} available.`} Guests do not use a seat.</p></div>
<div class="big">${seats.used} <span>of ${seats.limit} in use</span></div></div>
<div class="meter" role="img" aria-label="${seats.used} of ${seats.limit} seats in use: ${plural(seats.members, 'member')}, ${plural(seats.pendingInvites, 'pending invite')}, ${seats.available} available">${seg('m', seats.members)}${seg('p', seats.pendingInvites)}${seg('a', seats.available)}</div>
<ul class="legend"><li><i class="seg-m"></i><b>${seats.members}</b> ${seats.members === 1 ? 'Member' : 'Members'}</li><li><i class="seg-p"></i><b>${seats.pendingInvites}</b> ${seats.pendingInvites === 1 ? 'Pending invite' : 'Pending invites'}</li><li><i class="seg-a"></i><b>${seats.available}</b> Available</li></ul>
</div>`
}

export function overviewPage(frame: Frame): string {
  const { org, now } = frame
  const base = `/company/${e(org.slug ?? '')}`
  const support = supportState(org, now)
  const alone = org.seats && org.seats.members === 1 && org.seats.pendingInvites === 0
  const facts = [
    `<div class="card fact"><div class="label">Your role</div><div class="value">${e(ROLE_LABEL[org.role])}</div><p class="small">${org.isPrimaryOwner ? 'You are the primary owner.' : e(ROLE_ABOUT[org.role])}</p></div>`,
    `<div class="card fact"><div class="label">Plan</div><div class="value">${e(org.planName)}</div><p class="small">Managed by OctoTEK. Contact us to change it.</p></div>`,
    org.seats
      ? `<div class="card fact"><div class="label">Guests</div><div class="value num">${org.seats.guests}</div><p class="small">Guests have limited access and do not use a seat.</p></div>`
      : '',
    `<div class="card fact"><div class="label">OctoTEK Support access</div><div class="value">${e(support.text)}</div><p class="small">${support.on ? 'OctoTEK staff can help manage this organization for now.' : 'OctoTEK staff cannot see your members or change this organization.'}${isAdmin(org) ? ` <a href="${base}/settings">Manage</a>` : ''}</p></div>`
  ].join('')
  const next =
    alone && canManage(org)
      ? `<div class="card"><div class="setting"><div><h2>Invite your team</h2><p class="lead">You are the only member so far. Invite the people you work with and choose a role for each of them.</p></div><a class="btn primary" href="${base}/members">Invite people</a></div></div>`
      : ''
  return shell(
    frame,
    'overview',
    'Overview',
    `<h1>${e(org.name)}</h1><p class="sub">${e(org.planName)} plan</p>
${next}${seatCard(org)}<div class="grid">${facts}</div>`
  )
}

const roleOptions = (roles: readonly OrgRole[], selected?: OrgRole) =>
  roles
    .map(
      (role) =>
        `<option value="${role}"${role === selected ? ' selected' : ''}>${ROLE_LABEL[role]}</option>`
    )
    .join('')

const grantable = (org: OrgSummary) =>
  ORG_ROLES.filter((role) => ROLE_RANK[role] <= ROLE_RANK[org.role])

/** Whether the console offers actions on this person; the database decides for real. */
export function canActOn(org: OrgSummary, viewer: Viewer, member: OrgMember): boolean {
  return (
    canManage(org) &&
    member.userId !== viewer.id &&
    !member.isPrimaryOwner &&
    member.status !== 'removed' &&
    ROLE_RANK[member.role] <= ROLE_RANK[org.role]
  )
}

function inviteForm(org: OrgDetail): string {
  const base = `/company/${e(org.slug ?? '')}`
  const full = org.seats !== null && org.seats.available === 0
  const roles = grantable(org).filter((role) => !full || role === 'guest')
  const note = full
    ? `<div class="note" style="margin:12px 0 16px"><strong>All ${org.seats?.limit ?? 0} seats are in use.</strong>Contact OctoTEK to add seats. You can still invite guests, who do not use a seat.</div>`
    : ''
  const role =
    roles.length === 1
      ? `${hidden('role', roles[0])}<div class="f role"><span class="label">Role</span><input type="text" value="${ROLE_LABEL[roles[0]]}" readonly aria-label="Role"></div>`
      : `<div class="f role"><label for="invite-role">Role</label><select id="invite-role" name="role">${roleOptions([...roles].reverse(), 'member')}</select></div>`
  const seats =
    org.seats && !full
      ? `${plural(org.seats.available, 'seat')} of ${org.seats.limit} available. `
      : ''
  return `<div class="card"><h2>${full ? 'Invite a guest' : 'Invite people'}</h2>
${note}<form method="post" action="${base}/invites" style="margin-top:14px"><div class="row">
<div class="f"><label for="invite-email">Email</label><input id="invite-email" name="email" type="email" autocomplete="off" maxlength="${EMAIL_MAX}" placeholder="name@company.com" required></div>
${role}<button class="btn primary" type="submit">Send invite</button></div>
<p class="hint">${seats}The invite link works once, only for that address, for 14 days.</p></form></div>`
}

function inviteRows(org: OrgDetail, invites: OrgInvite[], now: number): string {
  const base = `/company/${e(org.slug ?? '')}`
  return invites
    .map((invite) => {
      const mine = ROLE_RANK[invite.role] <= ROLE_RANK[org.role]
      const actions =
        canManage(org) && mine
          ? `<form class="inline" method="post" action="${base}/invites/${e(invite.id)}/resend"><button class="btn sm" type="submit">Resend</button></form>
<details class="confirm"><summary class="btn sm danger"><span class="ask-for">Revoke</span><span class="shut">Cancel</span></summary><div class="ask"><form method="post" action="${base}/invites/${e(invite.id)}/revoke"><button class="btn sm danger" type="submit">Revoke invite</button></form></div></details>`
          : ''
      return `<tr><td class="main trunc" title="${e(invite.email)}"><span class="nm">${e(invite.email)}</span></td>
<td data-l="Role">${e(ROLE_LABEL[invite.role])}</td>
<td data-l="Sent">${when(invite.lastSentAt, now)}</td>
<td data-l="Expires">${e(day(invite.expiresAt))}</td>
<td data-l="Invited by" class="trunc"${invite.invitedByStaff ? '' : ` title="${e(invite.invitedByEmail ?? '')}"`}>${invite.invitedByStaff ? '<span class="pill brand">OctoTEK Support</span>' : e(invite.invitedByEmail ?? 'Unknown')}</td>
<td class="act">${actions}</td></tr>`
    })
    .join('')
}

const statusPill = (status: MemberStatus) =>
  `<span class="pill ${status === 'active' ? 'ok' : 'warn'}">${STATUS_LABEL[status]}</span>`

export function membersPage(frame: Frame, roster: OrgRoster): string {
  const { org, viewer, now } = frame
  const base = `/company/${e(org.slug ?? '')}`
  const manage = canManage(org)
  const anyActions = roster.members.some((member) => canActOn(org, viewer, member))
  const rows = roster.members
    .map((member) => {
      const you = member.userId === viewer.id
      const action = canActOn(org, viewer, member)
        ? `<a class="btn sm" href="${base}/members/${e(member.userId)}">Manage<span class="skip"> ${e(member.name ?? member.email)}</span></a>`
        : ''
      return `<tr><td class="main"><div class="person">${avatar(member.name, member.email)}<span class="nm">${e(member.name ?? member.email.split('@')[0])}</span>${you ? '<span class="pill quiet">You</span>' : ''}</div></td>
<td data-l="Email" class="under trunc" title="${e(member.email)}">${e(member.email)}</td>
<td data-l="Role">${e(ROLE_LABEL[member.role])}${member.isPrimaryOwner ? '<span class="pill quiet tag">Primary</span>' : ''}</td>
<td data-l="Status">${statusPill(member.status)}</td>
<td data-l="Joined">${e(day(member.joinedAt))}</td>
${anyActions ? `<td class="act">${action}</td>` : ''}</tr>`
    })
    .join('')
  const guestNote =
    org.role === 'guest'
      ? '<p class="hint">As a guest you can see your own membership only.</p>'
      : ''
  const invites = isAdmin(org)
    ? `<section class="section"><h2>Pending invites<span class="count">${roster.invites.length}</span></h2>
${
  roster.invites.length
    ? `<div class="panel"><table class="cards"><thead><tr><th>Email</th><th>Role</th><th>Sent</th><th>Expires</th><th>Invited by</th><th class="act"><span class="skip">Actions</span></th></tr></thead><tbody>${inviteRows(org, roster.invites, now)}</tbody></table></div>
<p class="hint">A pending invite holds a seat until it is accepted, revoked or expires. Resending creates a new link and the old one stops working.</p>`
    : '<div class="card empty"><strong>No pending invites</strong>Invites you send appear here until they are accepted.</div>'
}</section>`
    : ''
  return shell(
    frame,
    'members',
    'Members',
    `<div class="head"><div><h1>Members</h1><p class="sub">${isAdmin(org) ? 'Invite people, change roles and manage access.' : 'The people in this organization.'}</p></div></div>
${manage ? inviteForm(org) : ''}
<section class="section"><h2>People<span class="count">${roster.members.length}</span></h2>
<div class="panel"><table class="cards"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Joined</th>${anyActions ? '<th class="act"><span class="skip">Actions</span></th>' : ''}</tr></thead><tbody>${rows}</tbody></table></div>${guestNote}</section>
${invites}`
  )
}

export function confirm(args: {
  label: string
  question: string
  action: string
  fields?: string
  button: string
}): string {
  return `<details class="confirm"><summary class="btn danger"><span class="ask-for">${e(args.label)}</span><span class="shut">Cancel</span></summary><div class="ask"><p>${e(args.question)}</p><form method="post" action="${args.action}">${args.fields ?? ''}<button class="btn danger" type="submit">${e(args.button)}</button></form></div></details>`
}

export function memberPage(frame: Frame, member: OrgMember): string {
  const { org } = frame
  const base = `/company/${e(org.slug ?? '')}`
  const self = `${base}/members/${e(member.userId)}`
  const name = member.name ?? member.email
  const roles = grantable(org)
  const access =
    member.status === 'suspended'
      ? `<div class="setting"><div><h3>Reactivate</h3><p class="lead">Gives ${e(name)} access again.${member.role === 'guest' ? '' : ' This uses a seat.'}</p></div>
<form method="post" action="${self}/status">${hidden('status', 'active')}<button class="btn" type="submit">Reactivate</button></form></div>`
      : `<div class="setting"><div><h3>Suspend</h3><p class="lead">Blocks access right away but keeps their place in the organization. A suspended person does not use a seat.</p></div>
${confirm({ label: 'Suspend', question: `Suspend ${name}? They lose access until you reactivate them.`, action: `${self}/status`, fields: hidden('status', 'suspended'), button: `Yes, suspend ${name}` })}</div>`
  return shell(
    frame,
    'members',
    name,
    `<a class="back" href="${base}/members">&larr; Members</a>
<div class="person" style="margin-bottom:24px">${avatar(member.name, member.email, true)}<div style="min-width:0"><h1>${e(name)}</h1><p class="muted" style="overflow-wrap:anywhere">${e(member.email)} · Joined ${e(day(member.joinedAt))} ${statusPill(member.status)}</p></div></div>
<div class="card"><h2>Role</h2><p class="lead">${e(ROLE_ABOUT[member.role])}</p>
<form method="post" action="${self}/role" style="margin-top:14px"><div class="row"><div class="f role"><label for="role">Role</label><select id="role" name="role">${roleOptions([...roles].reverse(), member.role)}</select></div><button class="btn primary" type="submit">Save role</button></div>
${member.role === 'guest' ? '<p class="hint">Changing a guest to another role uses a seat.</p>' : ''}</form></div>
<div class="card"><h2>Access</h2>
<div style="margin-top:14px">${access}</div>
<hr style="border:0;border-top:1px solid var(--line);margin:20px 0">
<div class="setting"><div><h3>Remove from organization</h3><p class="lead">Ends access at once and frees the seat. The organization keeps everything they created. You can invite them again later.</p></div>
${confirm({ label: 'Remove', question: `Remove ${name} from ${org.name}?`, action: `${self}/status`, fields: hidden('status', 'removed'), button: `Yes, remove ${name}` })}</div></div>`,
    true
  )
}

const SUPPORT_CHOICES: [number, string][] = [
  [24, '1 day'],
  [168, '7 days'],
  [672, '28 days']
]

function supportCard(frame: Frame, grant: SupportGrant | null): string {
  const { org, now } = frame
  const base = `/company/${e(org.slug ?? '')}`
  const about = `<p class="lead">When this is on, OctoTEK staff can invite people and change roles and access for you, so they can help set up or fix your organization. It is off unless you turn it on, it ends by itself, and everything staff do is recorded in your audit log.</p>`
  if (!isAdmin(org)) {
    const state = supportState(org, now)
    return `<div class="card"><h2>OctoTEK Support access <span class="pill ${state.on ? 'ok' : 'quiet'} tag">${e(state.text)}</span></h2>${about}<p class="hint">Only owners and admins can change this.</p></div>`
  }
  const live = grant && !grant.revokedAt && Date.parse(grant.expiresAt) > now ? grant : null
  if (live) {
    return `<div class="card"><h2>OctoTEK Support access <span class="pill ok tag">On</span></h2>${about}
<dl class="kv"><dt>Turned on by</dt><dd>${e(live.grantedByEmail)}</dd><dt>Reason</dt><dd>${live.reason ? e(live.reason) : '<span class="muted">No reason given</span>'}</dd><dt>Started</dt><dd>${e(dayTime(live.startsAt))}</dd><dt>Ends</dt><dd>${e(dayTime(live.expiresAt))} (${e(relative(live.expiresAt, now))})</dd></dl>
<form method="post" action="${base}/support/end"><button class="btn danger" type="submit">End support access now</button></form></div>`
  }
  return `<div class="card"><h2>OctoTEK Support access <span class="pill quiet tag">Off</span></h2>${about}
${
  canManage(org)
    ? `<form method="post" action="${base}/support/grant" style="margin-top:16px"><div class="stack">
<div style="max-width:200px"><label for="hours">Allow access for</label><select id="hours" name="hours">${SUPPORT_CHOICES.map(([hours, label]) => `<option value="${hours}">${label}</option>`).join('')}</select></div>
<div><label for="reason">Reason</label><textarea id="reason" name="reason" maxlength="${SUPPORT_REASON_MAX}" placeholder="For example: help adding our team"></textarea><p class="hint">Optional. Shown in the audit log.</p></div>
<div><button class="btn primary" type="submit">Turn on support access</button></div></div></form>`
    : ''
}</div>`
}

export function settingsPage(
  frame: Frame,
  extra: { grant: SupportGrant | null; members: OrgMember[] }
): string {
  const { org, viewer } = frame
  const base = `/company/${e(org.slug ?? '')}`
  const manage = canManage(org)
  const nameCard = manage
    ? `<div class="card"><h2>Organization name</h2><p class="lead">Shown to everyone in the organization and on invites.</p>
<form method="post" action="${base}/rename" style="margin-top:14px"><div class="row"><div class="f"><label for="name">Name</label><input id="name" name="name" type="text" value="${e(org.name)}" maxlength="${ORG_NAME_MAX}" required></div><button class="btn primary" type="submit">Save name</button></div></form></div>`
    : `<div class="card"><h2>Organization name</h2><p style="font-size:16px;font-weight:600;margin-top:6px;overflow-wrap:anywhere">${e(org.name)}</p><p class="hint">${isAdmin(org) ? 'The name cannot be changed while the organization is suspended.' : 'Only owners and admins can change the name.'}</p></div>`
  const candidates = extra.members.filter(
    (member) => member.userId !== viewer.id && member.status === 'active'
  )
  const transfer = !org.isPrimaryOwner
    ? ''
    : !manage
      ? ''
      : candidates.length
        ? `<div class="card"><h2>Transfer primary ownership</h2><p class="lead">The primary owner is the one person who cannot be removed or demoted. After a transfer you stay an owner, and the new primary owner becomes an owner if they are not one yet.</p>
<form method="post" action="${base}/transfer" style="margin-top:16px"><div class="stack">
<div><label for="to">New primary owner</label><select id="to" name="userId" required><option value="">Choose a person</option>${candidates.map((member) => `<option value="${e(member.userId)}">${e(member.name ? `${member.name} (${member.email})` : member.email)}</option>`).join('')}</select></div>
<div><label for="confirm">Type the organization name to confirm</label><input id="confirm" name="confirm" type="text" autocomplete="off" required><p class="hint">Type <strong>${e(org.name)}</strong> exactly.</p></div>
<div><button class="btn danger" type="submit">Transfer primary ownership</button></div></div></form></div>`
        : `<div class="card"><h2>Transfer primary ownership</h2><p class="lead">There is nobody to transfer to yet. Invite another person first, then you can make them the primary owner.</p></div>`
  const leave = org.isPrimaryOwner
    ? `<div class="card"><h2>Leave organization</h2><p class="lead">You are the primary owner, so you cannot leave. An organization always needs a primary owner. Transfer primary ownership to someone else first, then you can leave.</p></div>`
    : org.status !== 'active'
      ? `<div class="card"><h2>Leave organization</h2><p class="lead">You cannot leave while the organization is suspended. Contact OctoTEK.</p></div>`
      : `<div class="card"><div class="setting"><div><h2>Leave organization</h2><p class="lead">You lose access to ${e(org.name)} right away. The organization keeps everything you created, and your Personal space is not affected.</p></div>
${confirm({ label: 'Leave organization', question: `Leave ${org.name}? You will need a new invite to come back.`, action: `${base}/leave`, button: 'Yes, leave organization' })}</div></div>`
  return shell(
    frame,
    'settings',
    'Settings',
    `<h1>Settings</h1><p class="sub">${isAdmin(org) ? 'Organization details, support access and ownership.' : 'Organization details and your membership.'}</p>
${nameCard}${supportCard(frame, extra.grant)}${transfer}${leave}`,
    true
  )
}

// ---- audit log

const text = (value: unknown): string =>
  typeof value === 'string' ? value : typeof value === 'number' ? String(value) : ''

/** The sentence after the actor's name, already escaped. */
const members = (count: unknown): string =>
  typeof count === 'number' ? plural(count, 'member') : 'members'

function auditSentence(entry: OrgAuditEntry): string {
  const target = `<strong>${e(entry.targetLabel ?? 'someone')}</strong>`
  const before = entry.before ?? {}
  const after = entry.after ?? {}
  const from = (key: string) => e(text(before[key]) || 'unknown')
  const to = (key: string) => e(text(after[key]) || 'unknown')
  switch (entry.action) {
    case 'member.invited':
      return `invited ${target} as ${e(roleLabel(after.role))}`
    case 'invite.resent':
      return `sent a new invite link to ${target}`
    case 'invite.revoked':
      return `revoked the invite for ${target}`
    case 'member.joined':
      return `joined as ${e(roleLabel(after.role))}`
    case 'member.role_changed':
      return `changed ${target} from ${e(roleLabel(before.role))} to ${e(roleLabel(after.role))}`
    case 'member.suspended':
      return `suspended ${target}`
    case 'member.reactivated':
      return `reactivated ${target}`
    case 'member.removed':
      return `removed ${target} from the organization`
    case 'member.left':
      return 'left the organization'
    case 'org.created':
      return 'created the organization'
    case 'org.renamed':
      return `renamed the organization from ${from('name')} to <strong>${to('name')}</strong>`
    case 'org.seats_changed':
      return `changed the number of seats from ${from('seatLimit')} to ${to('seatLimit')}`
    case 'org.plan_changed':
      return `changed the plan from ${from('planKey')} to ${to('planKey')}`
    case 'org.billing_changed':
      return 'updated the billing contact'
    case 'org.updated':
      return 'updated the organization details'
    case 'org.status_changed':
      return after.status === 'suspended'
        ? 'suspended the organization'
        : after.status === 'active'
          ? 'reactivated the organization'
          : `changed the organization status to ${to('status').replaceAll('_', ' ')}`
    case 'owner.primary_transferred':
    case 'org.primary_owner_transferred':
      return `made ${target} the primary owner`
    case 'support_access.granted': {
      const until = text(after.expiresAt)
      return `turned on OctoTEK Support access${until && day(until) ? ` until ${e(day(until))}` : ''}`
    }
    case 'support_access.revoked':
      return 'ended OctoTEK Support access'
    case 'group.created':
      return `created the group ${target}`
    case 'group.updated':
      return before.name === after.name
        ? `changed the description of the group ${target}`
        : `renamed the group ${from('name')} to <strong>${to('name')}</strong>`
    case 'group.deleted':
      return `deleted the group ${target}`
    case 'group.members_added':
      return `added ${e(members(after.added))} to the group ${target}`
    case 'group.members_removed':
      return `removed ${e(members(before.removed))} from the group ${target}`
    default:
      return (
        knowledgeAuditSentence(entry) ??
        `made a change (${e(entry.action.replace(/[._]/g, ' '))})${entry.targetLabel ? ` to ${target}` : ''}`
      )
  }
}

function auditActor(entry: OrgAuditEntry, names: Map<string, string>): string {
  if (entry.actorType === 'staff') {
    return '<span class="pill brand">OctoTEK Support</span>'
  }
  if (entry.actorType === 'system') {
    return `<strong>${NAME}</strong>`
  }
  const email = entry.actorEmail ?? ''
  const name = names.get(email)
  return `<strong>${e(email || 'Someone')}</strong>${name ? ` <span class="muted small">(${e(name)})</span>` : ''}`
}

export function auditPage(
  frame: Frame,
  args: {
    entries: OrgAuditEntry[]
    olderBefore: number | null
    paged: boolean
    members: OrgMember[]
  }
): string {
  const { org, now } = frame
  const base = `/company/${e(org.slug ?? '')}`
  const names = new Map(
    args.members.filter((m) => m.name).map((m) => [m.email, m.name as string] as const)
  )
  const rows = args.entries
    .map(
      (entry) =>
        `<li><div class="what">${auditActor(entry, names)} ${auditSentence(entry)}${entry.actorType === 'staff' && entry.actorEmail ? ` <span class="muted small">(${e(entry.actorEmail)})</span>` : ''}</div>
<div class="when">${e(relative(entry.at, now))}<span>${e(dayTime(entry.at))}</span></div></li>`
    )
    .join('')
  const pager =
    args.paged || args.olderBefore !== null
      ? `<div class="pager">${args.paged ? `<a class="btn" href="${base}/audit">Newest</a>` : ''}${args.olderBefore !== null ? `<a class="btn" href="${base}/audit?before=${args.olderBefore}">Older</a>` : ''}</div>`
      : ''
  return shell(
    frame,
    'audit',
    'Audit log',
    `<h1>Audit log</h1><p class="sub">Every change to members, invites and settings, newest first. Actions by OctoTEK staff are marked OctoTEK Support.</p>
${rows ? `<div class="panel"><ol class="log">${rows}</ol></div>${pager}` : `<div class="card empty"><strong>Nothing here yet</strong>Changes to this organization will be listed here.</div>${pager}`}`
  )
}

export function restrictedPage(
  frame: Frame,
  tab: 'audit' | 'groups',
  title: string,
  message: string
): string {
  return shell(
    frame,
    tab,
    title,
    `<h1>${e(title)}</h1><div class="card empty" style="margin-top:20px"><strong>${e(message)}</strong>Ask an owner or admin of ${e(frame.org.name)} if you need this.</div>`
  )
}
