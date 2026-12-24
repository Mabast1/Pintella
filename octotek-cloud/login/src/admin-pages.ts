import { createHash } from 'node:crypto'
import { OCTOPUS_PATH } from './logo'
import { escapeHtml as e } from './pages'
import type { AuditRow, StaffMember } from './admin-supabase'
import type { Resource } from './resources'

// Copies a resource's client link; the only script in the portal.
const COPY_SCRIPT = `document.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-copy]')
  if (!button) return
  navigator.clipboard.writeText(button.dataset.copy).then(() => {
    const label = button.textContent
    button.textContent = 'Copied'
    setTimeout(() => { button.textContent = label }, 1500)
  })
})`
const COPY_SCRIPT_HASH = `sha256-${createHash('sha256').update(COPY_SCRIPT).digest('base64')}`

export const ADMIN_CSP = `default-src 'none'; style-src 'unsafe-inline'; img-src data: 'self'; media-src 'self'; script-src '${COPY_SCRIPT_HASH}'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`

/** The public watch page: no forms, no scripts. */
export const WATCH_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data: 'self'; media-src 'self'; base-uri 'none'; form-action 'none'"

const STYLE = `
:root { color-scheme: dark light; --pink: #F24E6E; --pink-deep: #D93A5B; --soft: #F7B6C8;
  --bg: #141117; --card: #201C25; --line: rgba(246, 237, 230, 0.10); --muted: rgba(246, 237, 230, 0.62);
  --field: rgba(246, 237, 230, 0.04); --text: #F6EDE6; --ok: #5FD39A; }
@media (prefers-color-scheme: light) {
  :root { --bg: #F6EDE6; --card: #FFFFFF; --line: rgba(42, 37, 48, 0.10); --muted: rgba(42, 37, 48, 0.62);
    --field: rgba(42, 37, 48, 0.03); --text: #2A2530; --ok: #1E8E57; }
}
* { box-sizing: border-box; }
html { background: var(--bg); }
body { margin: 0; min-height: 100vh; color: var(--text); background: var(--bg);
  font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, system-ui, sans-serif; -webkit-font-smoothing: antialiased; }
a { color: inherit; }
header { display: flex; align-items: center; gap: 24px; padding: 14px 28px; border-bottom: 1px solid var(--line);
  background: var(--card); position: sticky; top: 0; z-index: 1; }
.brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 17px; letter-spacing: -0.02em; text-decoration: none; }
.brand svg { width: 21px; height: 22px; }
.brand span { color: var(--pink); }
.badge { font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 999px; background: rgba(242, 78, 110, 0.14); color: var(--pink); }
nav { display: flex; gap: 4px; flex: 1; }
nav a { text-decoration: none; padding: 6px 12px; border-radius: 8px; color: var(--muted); font-weight: 500; }
nav a:hover { background: var(--field); color: var(--text); }
nav a.on { background: var(--field); color: var(--text); }
.who { display: flex; align-items: center; gap: 12px; color: var(--muted); font-size: 13px; }
.who form { margin: 0; }
.link { background: none; border: 0; color: var(--muted); font: inherit; cursor: pointer; padding: 0; text-decoration: underline; }
main { max-width: 1180px; margin: 0 auto; padding: 28px; }
h1 { font-size: 22px; letter-spacing: -0.02em; margin: 0 0 4px; }
h2 { font-size: 15px; margin: 32px 0 12px; }
.sub { color: var(--muted); margin: 0 0 24px; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 12px; }
.stat { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 16px 18px; }
.stat b { display: block; font-size: 26px; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
.stat span { color: var(--muted); font-size: 12px; }
.cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 16px; }
.panel { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 6px 0; overflow-x: auto; }
table { width: 100%; border-collapse: collapse; }
th, td { text-align: left; padding: 10px 16px; border-bottom: 1px solid var(--line); white-space: nowrap; }
th { font-size: 12px; font-weight: 600; color: var(--muted); }
tr:last-child td { border-bottom: 0; }
td.wrap { white-space: normal; }
tbody tr:hover { background: var(--field); }
.num { text-align: right; font-variant-numeric: tabular-nums; }
.muted { color: var(--muted); }
.pill { display: inline-block; font-size: 11px; padding: 1px 8px; border-radius: 999px; border: 1px solid var(--line); margin-right: 4px; }
.pill.ok { color: var(--ok); border-color: currentColor; }
.pill.warn { color: var(--pink); border-color: currentColor; }
.bar { height: 6px; border-radius: 3px; background: var(--pink); opacity: 0.8; }
form.search { display: flex; gap: 8px; margin-bottom: 16px; }
input { height: 38px; padding: 0 12px; border-radius: 10px; border: 1px solid var(--line); font: inherit;
  background: var(--field); color: inherit; }
input:focus { outline: none; border-color: var(--pink); box-shadow: 0 0 0 3px rgba(242, 78, 110, 0.18); }
form.search input { flex: 1; max-width: 420px; }
button.primary { height: 38px; padding: 0 16px; border: 0; border-radius: 10px; background: var(--pink); color: #fff;
  font: inherit; font-weight: 600; cursor: pointer; }
button.primary:hover { background: var(--pink-deep); }
.pager { display: flex; gap: 12px; align-items: center; margin-top: 14px; color: var(--muted); }
dl { display: grid; grid-template-columns: max-content 1fr; gap: 8px 24px; margin: 0; padding: 16px 18px; }
dt { color: var(--muted); }
dd { margin: 0; }
.empty { padding: 16px; color: var(--muted); }
.note { color: var(--muted); font-size: 12px; margin-top: 8px; }
/* Sign-in pages */
.center { min-height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 24px; padding: 32px 16px; }
.card { width: min(420px, 100%); background: var(--card); border: 1px solid var(--line); border-radius: 20px; padding: 32px; }
.card h1 { margin-bottom: 8px; }
.card p { color: var(--muted); margin: 0 0 20px; }
.card label { display: block; font-size: 13px; font-weight: 600; margin-bottom: 8px; }
.card input { width: 100%; height: 46px; }
.card button.primary { width: 100%; height: 46px; margin-top: 16px; }
.code { text-align: center; letter-spacing: 8px; font-size: 22px; font-weight: 700; }
.error { background: rgba(242, 78, 110, 0.12); color: var(--soft); border: 1px solid rgba(242, 78, 110, 0.35);
  padding: 10px 12px; border-radius: 10px; margin-bottom: 16px; }
@media (prefers-color-scheme: light) { .error { color: #8a1f30; } }
.qr { display: block; width: 200px; height: 200px; margin: 0 auto 16px; background: #fff; border-radius: 12px; padding: 8px; }
.secret { font-family: ui-monospace, Menlo, monospace; font-size: 13px; word-break: break-all; background: var(--field);
  padding: 8px 10px; border-radius: 8px; margin-bottom: 8px; }
/* Resources */
.res { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 16px; }
.res-card { background: var(--card); border: 1px solid var(--line); border-radius: 14px; overflow: hidden; display: flex; flex-direction: column; }
.res-media { background: #000; aspect-ratio: 16 / 9; display: flex; align-items: center; justify-content: center; }
.res-media video, .res-media img { width: 100%; height: 100%; object-fit: contain; display: block; }
.res-file { color: var(--muted); font-weight: 600; letter-spacing: 0.04em; }
.res-body { padding: 14px 16px 16px; display: flex; flex-direction: column; gap: 10px; flex: 1; }
.res-body h3 { margin: 0; font-size: 15px; letter-spacing: -0.01em; }
.res-body p { margin: 0; color: var(--muted); }
.res-meta { color: var(--muted); font-size: 12px; }
.res-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: auto; }
.res-actions form { margin: 0; }
.btn { display: inline-flex; align-items: center; height: 32px; padding: 0 12px; border-radius: 8px; border: 1px solid var(--line);
  background: var(--field); color: var(--text); font: inherit; font-size: 13px; font-weight: 500; cursor: pointer; text-decoration: none; }
.btn:hover { border-color: var(--pink); }
.btn.pink { background: var(--pink); border-color: var(--pink); color: #fff; }
.btn.pink:hover { background: var(--pink-deep); }
.btn.quiet { border-color: transparent; background: none; color: var(--muted); }
.share { display: flex; gap: 8px; align-items: center; }
.share input { flex: 1; height: 32px; font-size: 12px; min-width: 0; }
details.add { margin-top: 28px; background: var(--card); border: 1px solid var(--line); border-radius: 14px; }
details.add summary { cursor: pointer; padding: 14px 18px; font-weight: 600; }
details.add form { display: grid; gap: 12px; padding: 0 18px 18px; max-width: 560px; }
details.add label { font-size: 13px; font-weight: 600; display: grid; gap: 6px; }
details.add textarea { min-height: 70px; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--line); font: inherit; background: var(--field); color: inherit; }
details.add input[type=file] { height: auto; padding: 8px; }
.flash { background: rgba(95, 211, 154, 0.12); border: 1px solid rgba(95, 211, 154, 0.4); padding: 10px 12px; border-radius: 10px; margin-bottom: 16px; }
/* Presenting and the public watch page */
body.stage { background: #0B090D; color: #F6EDE6; }
.stage-wrap { min-height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 20px; padding: 28px; }
.stage-top { width: min(1280px, 100%); display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.stage-top .brand span.badge { display: none; }
.stage video, .stage img { width: min(1280px, 100%); max-height: 78vh; border-radius: 16px; background: #000; box-shadow: 0 24px 80px rgba(0, 0, 0, 0.55); }
.stage h1 { font-size: 24px; margin: 0; text-align: center; }
.stage p { color: rgba(246, 237, 230, 0.62); margin: 0; text-align: center; max-width: 720px; }
.stage a.btn { color: #F6EDE6; }
`

const MARK = `<svg viewBox="0 0 770 811" aria-hidden="true"><path fill="#F24E6E" fill-rule="evenodd" d="${OCTOPUS_PATH}"/></svg>`

function doc(title: string, body: string, bodyClass = '', extraStyle = ''): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer"><meta name="robots" content="noindex, nofollow"><title>${e(title)} · ${bodyClass === 'stage' ? 'OctoTEK' : 'OctoTEK Admin'}</title>
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 770 811"><path fill="#F24E6E" fill-rule="evenodd" d="${OCTOPUS_PATH}"/></svg>`)}">
<style>${STYLE}${extraStyle}</style></head><body${bodyClass ? ` class="${bodyClass}"` : ''}>${body}${bodyClass === 'stage' ? '' : `<script>${COPY_SCRIPT}</script>`}</body></html>`
}

function brand(): string {
  return `<a class="brand" href="/">${MARK}<div>Octo<span>TEK</span></div><span class="badge">Admin</span></a>`
}

function card(title: string, inner: string): string {
  return doc(title, `<div class="center">${brand()}<div class="card">${inner}</div></div>`)
}

export const errorBox = (error?: string) => (error ? `<div class="error">${e(error)}</div>` : '')

export function signInPage(error?: string): string {
  return card(
    'Sign in',
    `<h1>OctoTEK Admin</h1><p>For OctoTEK staff. Enter your work email and we will send you a code.</p>
${errorBox(error)}
<form method="post" action="/login">
<label for="email">Email</label>
<input id="email" name="email" type="email" autocomplete="email" required autofocus>
<button class="primary" type="submit">Email me a code</button>
</form>`
  )
}

export function emailCodePage(email: string, error?: string): string {
  return card(
    'Enter your code',
    `<h1>Check your email</h1><p>If <strong>${e(email)}</strong> is on the staff list, a code is on its way. Enter it below, or open the link in the email in this browser.</p>
${errorBox(error)}
<form method="post" action="/verify">
<label for="code">Code</label>
<input id="code" class="code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6,10}" required autofocus>
<button class="primary" type="submit">Continue</button>
</form>
<p class="note"><a href="/login">Use a different email</a></p>`
  )
}

/** Supabase sends the QR code as a raw SVG data URL; re-encode it so '#' and quotes survive. */
export function svgDataUrl(value: string): string {
  const comma = value.indexOf(',')
  if (comma < 0 || value.slice(0, comma).includes(';base64')) return value
  return `data:image/svg+xml,${encodeURIComponent(value.slice(comma + 1))}`
}

export function mfaEnrollPage(args: {
  factorId: string
  qrCode: string
  secret: string
  error?: string
}): string {
  const qr = args.qrCode.startsWith('data:image/svg+xml')
    ? `<img class="qr" alt="Two-step sign-in QR code" src="${e(svgDataUrl(args.qrCode))}">`
    : ''
  return card(
    'Set up two-step sign-in',
    `<h1>Set up two-step sign-in</h1><p>Admin access needs an authenticator app (1Password, Google Authenticator, Authy and similar). Scan this code, then enter the 6 digits it shows.</p>
${errorBox(args.error)}
${qr}
<div class="secret">${e(args.secret)}</div>
<p class="note">Can't scan? Type the key above into your app.</p>
<form method="post" action="/mfa">
<input type="hidden" name="factor" value="${e(args.factorId)}">
<label for="code">6-digit code</label>
<input id="code" class="code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" required autofocus>
<button class="primary" type="submit">Turn on and continue</button>
</form>`
  )
}

export function mfaChallengePage(factorId: string, error?: string): string {
  return card(
    'Two-step sign-in',
    `<h1>Two-step sign-in</h1><p>Enter the 6-digit code from your authenticator app.</p>
${errorBox(error)}
<form method="post" action="/mfa">
<input type="hidden" name="factor" value="${e(factorId)}">
<label for="code">6-digit code</label>
<input id="code" class="code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" required autofocus>
<button class="primary" type="submit">Continue</button>
</form>
<form method="post" action="/sign-out"><p class="note"><button class="link" type="submit">Sign out</button></p></form>`
  )
}

export function adminMessagePage(title: string, message: string): string {
  return card(
    title,
    `<h1>${e(title)}</h1><p>${e(message)}</p><p class="note"><a href="/login">Back to sign in</a></p>`
  )
}

type Section = 'overview' | 'users' | 'companies' | 'resources' | 'staff' | 'audit'

/** Who is looking: the staff email, plus whether the Organizations section is switched on. */
export type Viewer = string | { email: string; organizations: boolean }

export function shell(
  section: Section,
  viewer: Viewer,
  title: string,
  body: string,
  extraStyle = ''
): string {
  const { email, organizations } =
    typeof viewer === 'string' ? { email: viewer, organizations: false } : viewer
  const link = (id: Section, href: string, label: string) =>
    `<a href="${href}"${section === id ? ' class="on"' : ''}>${label}</a>`
  return doc(
    title,
    `<header>${brand()}<nav>${link('overview', '/', 'Overview')}${link('users', '/users', 'Users')}${organizations ? link('companies', '/companies', 'Companies') : ''}${link('resources', '/resources', 'Resources')}${link('staff', '/staff', 'Staff')}${link('audit', '/audit', 'Audit log')}</nav>
<div class="who">${e(email)}<form method="post" action="/sign-out"><button class="link" type="submit">Sign out</button></form></div></header>
<main>${body}</main>`,
    '',
    extraStyle
  )
}

// ---- formatting ----

type Row = Record<string, unknown>
const s = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const n = (v: unknown): number => (typeof v === 'number' ? v : Number(v) || 0)
const list = (v: unknown): Row[] => (Array.isArray(v) ? (v as Row[]) : [])

export function when(value: unknown, now: number): string {
  const t = typeof value === 'string' ? Date.parse(value) : NaN
  if (!Number.isFinite(t)) return '<span class="muted">Never</span>'
  const diff = now - t
  const abs = Math.abs(diff)
  const ago = (count: number, unit: string) =>
    `${count} ${unit}${count === 1 ? '' : 's'} ${diff >= 0 ? 'ago' : 'from now'}`
  const text =
    abs < 60_000
      ? 'Just now'
      : abs < 3_600_000
        ? ago(Math.round(abs / 60_000), 'minute')
        : abs < 86_400_000
          ? ago(Math.round(abs / 3_600_000), 'hour')
          : abs < 60 * 86_400_000
            ? ago(Math.round(abs / 86_400_000), 'day')
            : new Date(t).toISOString().slice(0, 10)
  return `<span title="${e(new Date(t).toISOString().replace('T', ' ').slice(0, 16))} UTC">${text}</span>`
}

const PROVIDER_NAMES: Record<string, string> = {
  email: 'Email',
  github: 'GitHub',
  google: 'Google'
}
const providers = (v: unknown) =>
  list(v as unknown)
    .map((p) => `<span class="pill">${e(PROVIDER_NAMES[s(p)] ?? s(p))}</span>`)
    .join('') || '<span class="muted">None</span>'

const OS_NAMES: Record<string, string> = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }
function osName(value: unknown): string {
  const raw = s(value)
  if (!raw) return 'Unknown'
  const [platform, arch] = raw.split('-')
  return `${OS_NAMES[platform] ?? platform}${arch ? ` (${arch})` : ''}`
}

function bytes(value: unknown): string {
  const b = n(value)
  return b < 1024
    ? `${b} B`
    : b < 1024 * 1024
      ? `${(b / 1024).toFixed(1)} KB`
      : `${(b / 1048576).toFixed(1)} MB`
}

function breakdown(
  title: string,
  rows: Row[],
  format: (name: string) => string = (x) => x
): string {
  const max = Math.max(1, ...rows.map((r) => n(r.count)))
  const body = rows.length
    ? `<table><tbody>${rows
        .map(
          (r) =>
            `<tr><td>${e(format(s(r.name)))}</td><td style="width:45%"><div class="bar" style="width:${Math.max(4, Math.round((n(r.count) / max) * 100))}%"></div></td><td class="num">${n(r.count)}</td></tr>`
        )
        .join('')}</tbody></table>`
    : '<div class="empty">No data yet.</div>'
  return `<div><h2>${e(title)}</h2><div class="panel">${body}</div></div>`
}

// ---- pages ----

export function overviewPage(staffEmail: Viewer, o: Row): string {
  const stat = (value: unknown, label: string) =>
    `<div class="stat"><b>${n(value)}</b><span>${e(label)}</span></div>`
  const methodName = (x: string) => PROVIDER_NAMES[x] ?? x
  return shell(
    'overview',
    staffEmail,
    'Overview',
    `<h1>Overview</h1><p class="sub">Everyone signed in to OctoTEK. Versions and systems cover computers seen in the last 30 days.</p>
<div class="grid">${stat(o.users, 'Users')}${stat(o.new_7d, 'New this week')}${stat(o.new_30d, 'New in 30 days')}${stat(o.active_7d, 'Active this week')}${stat(o.devices, 'Computers')}${stat(o.sync_users, 'Using settings sync')}${stat(o.relay_users, 'Used the phone relay')}${stat(o.connector_users, 'Used the GitHub connector')}${stat(o.share_links, 'Live share links')}</div>
<div class="cols">${breakdown('App versions', list(o.versions))}${breakdown('Operating systems', list(o.systems), osName)}${breakdown('Sign-in methods', list(o.sign_in_methods), methodName)}</div>`
  )
}

export function usersPage(args: {
  staffEmail: Viewer
  search: string
  page: number
  pageSize: number
  total: number
  users: Row[]
  now: number
}): string {
  const { search, page, pageSize, total, users, now } = args
  const q = search ? `&q=${encodeURIComponent(search)}` : ''
  const rows = users
    .map(
      (
        u
      ) => `<tr><td><a href="/users/${encodeURIComponent(s(u.id))}"><strong>${e(s(u.email) || '(no email)')}</strong></a>${u.banned_until ? ' <span class="pill warn">Suspended</span>' : ''}<div class="muted">${e(s(u.name))}</div></td>
<td>${providers(u.providers)}</td><td>${when(u.created_at, now)}</td><td>${when(u.last_sign_in_at, now)}</td><td>${when(u.last_seen_at, now)}</td>
<td class="num">${n(u.devices)}</td><td>${e(s(u.app_version)) || '<span class="muted">Unknown</span>'}</td><td class="num">${u.colleagues == null ? '<span class="muted">-</span>' : n(u.colleagues)}</td><td class="num">${n(u.share_links)}</td></tr>`
    )
    .join('')
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const pager = `<div class="pager">${page > 1 ? `<a href="/users?page=${page - 1}${q}">Previous</a>` : ''}<span>Page ${page} of ${pages} · ${total} ${total === 1 ? 'user' : 'users'}</span>${page < pages ? `<a href="/users?page=${page + 1}${q}">Next</a>` : ''}</div>`
  return shell(
    'users',
    args.staffEmail,
    'Users',
    `<h1>Users</h1><p class="sub">Newest first. Search by email or name.</p>
<form class="search" method="get" action="/users"><input name="q" value="${e(search)}" placeholder="Email or name" aria-label="Search users"><button class="primary" type="submit">Search</button></form>
<div class="panel">${
      users.length
        ? `<table><thead><tr><th>Person</th><th>Signs in with</th><th>Signed up</th><th>Last sign-in</th><th>Last active</th><th class="num">Computers</th><th>App version</th><th class="num">Colleagues</th><th class="num">Share links</th></tr></thead><tbody>${rows}</tbody></table>`
        : '<div class="empty">No users match.</div>'
    }</div>${pager}`
  )
}

export function userPage(staffEmail: Viewer, u: Row, now: number, shareBase: string): string {
  const identities = list(u.identities)
  const mfa = list(u.mfa)
  const devices = list(u.devices)
  const shares = list(u.share_links)
  const colleagues = u.colleagues == null ? null : list(u.colleagues)
  const settings = (u.settings ?? null) as Row | null
  const verifiedMfa = mfa.some((f) => f.status === 'verified')
  const deviceName = (d: Row) =>
    d.relay_host
      ? '<span class="muted">Phone relay host</span>'
      : s(d.label)
        ? e(s(d.label))
        : '<span class="muted">Unnamed computer</span>'
  const deviceRows = devices
    .map(
      (
        d
      ) => `<tr><td>${deviceName(d)}</td><td>${e(osName(d.os))}</td><td>${e(s(d.app_version)) || '<span class="muted">Unknown</span>'}${d.channel ? ` <span class="pill">${e(s(d.channel))}</span>` : ''}</td>
<td>${when(d.first_seen_at, now)}</td><td>${when(d.last_seen_at, now)}</td><td>${when(d.last_relay_at, now)}</td><td>${when(d.last_connector_at, now)}</td></tr>`
    )
    .join('')
  const identityRows = identities
    .map(
      (i) =>
        `<tr><td>${e(PROVIDER_NAMES[s(i.provider)] ?? s(i.provider))}</td><td>${e(s(i.username) || s(i.email))}</td><td>${when(i.created_at, now)}</td><td>${when(i.last_sign_in_at, now)}</td></tr>`
    )
    .join('')
  const colleagueBody =
    colleagues === null
      ? '<div class="empty">Colleague sync is not switched on in the cloud yet.</div>'
      : colleagues.length
        ? `<table><thead><tr><th>Name</th><th>Role</th><th>Agent</th><th>Last synced</th></tr></thead><tbody>${colleagues
            .map(
              (c) =>
                `<tr><td>${e(s(c.name))}</td><td>${e(s(c.role)) || '<span class="muted">-</span>'}</td><td>${e(s(c.agent))}</td><td>${when(c.updated_at, now)}</td></tr>`
            )
            .join('')}</tbody></table>`
        : '<div class="empty">No synced colleagues.</div>'
  const shareRows = shares
    .map((a) => {
      const live = Date.parse(s(a.expires_at)) > now
      const title = e(s(a.title) || s(a.slug))
      return `<tr><td class="wrap">${live ? `<a href="${e(`${shareBase}/${encodeURIComponent(s(a.slug))}`)}" target="_blank" rel="noopener noreferrer">${title}</a>` : title}</td><td>${s(a.type) === 'text/markdown' ? 'Markdown' : 'HTML'}</td><td class="num">${bytes(a.bytes)}</td><td>${when(a.created_at, now)}</td><td>${when(a.updated_at, now)}</td><td>${live ? when(a.expires_at, now) : '<span class="pill">Expired</span>'}</td></tr>`
    })
    .join('')
  return shell(
    'users',
    staffEmail,
    s(u.email) || 'User',
    `<p class="sub"><a href="/users">Users</a></p>
<h1>${e(s(u.email) || '(no email)')}</h1><p class="sub">${e(s(u.name))}${u.is_staff ? ' <span class="pill ok">Staff</span>' : ''}${u.banned_until ? ' <span class="pill warn">Suspended</span>' : ''}</p>
<div class="panel"><dl>
<dt>User id</dt><dd>${e(s(u.id))}</dd>
<dt>Signs in with</dt><dd>${providers(u.providers)}</dd>
<dt>Signed up</dt><dd>${when(u.created_at, now)}</dd>
<dt>Last sign-in</dt><dd>${when(u.last_sign_in_at, now)}</dd>
<dt>Email confirmed</dt><dd>${when(u.email_confirmed_at, now)}</dd>
<dt>Two-step sign-in</dt><dd>${verifiedMfa ? '<span class="pill ok">On</span>' : '<span class="pill">Off</span>'}</dd>
<dt>Settings sync</dt><dd>${settings ? `${n(settings.keys)} settings, version ${n(settings.revision)}, last synced ${when(settings.updated_at, now)}` : '<span class="muted">Not used</span>'}</dd>
</dl></div>
<h2>Computers</h2><div class="panel">${devices.length ? `<table><thead><tr><th>Computer</th><th>System</th><th>App version</th><th>First seen</th><th>Last seen</th><th>Phone relay used</th><th>GitHub connector used</th></tr></thead><tbody>${deviceRows}</tbody></table>` : '<div class="empty">No computers reported yet. Computers show up after they refresh their sign-in on an app version that reports them.</div>'}</div>
<h2>Sign-in methods</h2><div class="panel">${identities.length ? `<table><thead><tr><th>Method</th><th>Account</th><th>Linked</th><th>Last used</th></tr></thead><tbody>${identityRows}</tbody></table>` : '<div class="empty">None.</div>'}</div>
<h2>Synced colleagues</h2><div class="panel">${colleagueBody}</div>
<h2>Share links</h2><div class="panel">${shares.length ? `<table><thead><tr><th>Title</th><th>Type</th><th class="num">Size</th><th>Created</th><th>Updated</th><th>Expires</th></tr></thead><tbody>${shareRows}</tbody></table>` : '<div class="empty">No share links.</div>'}</div>
<p class="note">Privacy: this page never shows chats, setting values, colleague personality files, share page contents or tokens. Opening it is recorded in the audit log.</p>`
  )
}

export function staffPage(staffEmail: Viewer, staff: StaffMember[], now: number): string {
  return shell(
    'staff',
    staffEmail,
    'Staff',
    `<h1>Staff</h1><p class="sub">People who can open this portal. Everyone here must use two-step sign-in.</p>
<div class="panel"><table><thead><tr><th>Email</th><th>Role</th><th>Added</th></tr></thead><tbody>${staff
      .map(
        (m) =>
          `<tr><td><a href="/users/${encodeURIComponent(m.userId)}">${e(m.email)}</a></td><td>Super admin</td><td>${when(m.addedAt, now)}</td></tr>`
      )
      .join('')}</tbody></table></div>
<p class="note">To add someone: they sign in to OctoTEK once, then run this in the Supabase SQL editor:<br><code>insert into public.octotek_staff (user_id, email) select id, email from auth.users where email = 'name@octotek.io';</code></p>`
  )
}

const ACTION_NAMES: Record<string, string> = {
  sign_in: 'Signed in',
  sign_out: 'Signed out',
  mfa_enrolled: 'Turned on two-step sign-in',
  view_users: 'Opened the user list',
  search_users: 'Searched users',
  view_user: 'Opened a user',
  add_resource: 'Added a resource',
  delete_resource: 'Deleted a resource',
  share_resource: 'Turned on a client link',
  unshare_resource: 'Turned off a client link',
  view_companies: 'Opened the organization list',
  search_companies: 'Searched organizations',
  view_company: 'Opened an organization',
  'org.create': 'Created an organization',
  'org.update': 'Changed an organization',
  'org.status': 'Changed an organization status',
  'org.invite_owner': 'Invited an organization owner',
  'org.invite_member': 'Invited an organization member',
  'org.member_role': 'Changed an organization member role',
  'org.member_status': 'Changed an organization member status'
}

export function auditPage(staffEmail: Viewer, rows: AuditRow[], now: number): string {
  return shell(
    'audit',
    staffEmail,
    'Audit log',
    `<h1>Audit log</h1><p class="sub">The last 200 things staff did in this portal.</p>
<div class="panel">${
      rows.length
        ? `<table><thead><tr><th>When</th><th>Staff</th><th>Action</th><th>Details</th></tr></thead><tbody>${rows
            .map(
              (r) =>
                `<tr><td>${when(r.at, now)}</td><td>${e(r.staffEmail)}</td><td>${e(ACTION_NAMES[r.action] ?? r.action)}</td><td class="wrap">${r.targetUserId ? `<a href="/users/${encodeURIComponent(r.targetUserId)}">${e(r.detail ?? r.targetUserId)}</a>` : e(r.detail ?? '')}</td></tr>`
            )
            .join('')}</tbody></table>`
        : '<div class="empty">Nothing yet.</div>'
    }</div>`
  )
}

// ---- resources ----

const kindOf = (r: Resource) =>
  r.type.startsWith('video/') ? 'video' : r.type.startsWith('image/') ? 'image' : 'file'

function media(r: Resource, src: string, poster: string | null, big = false): string {
  const kind = kindOf(r)
  if (kind === 'video') {
    return `<video controls playsinline preload="${big ? 'auto' : 'metadata'}"${poster ? ` poster="${e(poster)}"` : ''} src="${e(src)}"></video>`
  }
  if (kind === 'image') return `<img alt="${e(r.title)}" src="${e(src)}">`
  const ext = (r.fileName.split('.').pop() ?? 'file').toUpperCase().slice(0, 6)
  return `<span class="res-file">${e(ext)}</span>`
}

function size(b: number): string {
  return b < 1048576 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1048576).toFixed(1)} MB`
}

export function resourcesPage(args: {
  staffEmail: Viewer
  resources: Resource[]
  publicLink: (slug: string) => string
  flash?: string
  error?: string
  maxUploadMb: number
}): string {
  const cards = args.resources
    .map((r) => {
      const base = `/resources/${encodeURIComponent(r.id)}`
      const poster = r.poster ? `${base}/poster` : null
      const link = r.publicSlug ? args.publicLink(r.publicSlug) : null
      const share = link
        ? `<div class="share"><input readonly value="${e(link)}" aria-label="Client link"><button class="btn pink" type="button" data-copy="${e(link)}">Copy link</button></div>
<div class="res-actions"><a class="btn" href="${e(link)}" target="_blank" rel="noopener noreferrer">Open client page</a><form method="post" action="${base}/share"><input type="hidden" name="on" value="0"><button class="btn quiet" type="submit">Turn off link</button></form></div>`
        : `<div class="res-actions"><form method="post" action="${base}/share"><input type="hidden" name="on" value="1"><button class="btn" type="submit">Create client link</button></form></div>`
      return `<article class="res-card"><div class="res-media">${media(r, `${base}/file`, poster)}</div>
<div class="res-body"><h3>${e(r.title)}</h3>${r.description ? `<p>${e(r.description)}</p>` : ''}
<div class="res-meta">${e(r.fileName)} · ${size(r.bytes)} · added ${e(r.addedAt.slice(0, 10))}</div>
<div class="res-actions"><a class="btn pink" href="${base}">Present</a><a class="btn" href="${base}/file?download=1">Download</a>
<form method="post" action="${base}/delete"><button class="btn quiet" type="submit">Delete</button></form></div>
${share}</div></article>`
    })
    .join('')
  return shell(
    'resources',
    args.staffEmail,
    'Resources',
    `<h1>Resources</h1><p class="sub">Videos and files to show clients. Present opens a clean full-screen player; a client link lets anyone with it watch, until you turn it off.</p>
${args.flash ? `<div class="flash">${e(args.flash)}</div>` : ''}${errorBox(args.error)}
${cards ? `<div class="res">${cards}</div>` : '<div class="panel"><div class="empty">No resources yet. Add one below.</div></div>'}
<details class="add"${cards ? '' : ' open'}><summary>Add a resource</summary>
<form method="post" action="/resources" enctype="multipart/form-data">
<label>Title<input name="title" required maxlength="120"></label>
<label>Description<textarea name="description" maxlength="600"></textarea></label>
<label>File (video, picture or document, up to ${args.maxUploadMb} MB)<input type="file" name="file" required></label>
<label>Poster picture for a video (optional)<input type="file" name="poster" accept="image/*"></label>
<div><button class="primary" type="submit">Upload</button></div>
</form></details>`
  )
}

function stage(
  title: string,
  r: Resource,
  src: string,
  poster: string | null,
  top: string
): string {
  return doc(
    title,
    `<div class="stage-wrap"><div class="stage-top">${brandMark()}${top}</div>
${media(r, src, poster, true)}
<h1>${e(r.title)}</h1>${r.description ? `<p>${e(r.description)}</p>` : ''}</div>`,
    'stage'
  )
}

function brandMark(): string {
  return `<span class="brand">${MARK}<div>Octo<span>TEK</span></div></span>`
}

/** Staff presenting a resource on their own screen: no portal chrome. */
export function presentPage(r: Resource): string {
  const base = `/resources/${encodeURIComponent(r.id)}`
  return stage(
    r.title,
    r,
    `${base}/file`,
    r.poster ? `${base}/poster` : null,
    '<a class="btn" href="/resources">Back to resources</a>'
  )
}

/** What a client sees when they open a shared link. */
export function watchPage(r: Resource, slug: string): string {
  const base = `/watch/${encodeURIComponent(slug)}`
  return stage(r.title, r, `${base}/file`, r.poster ? `${base}/poster` : null, '')
}
