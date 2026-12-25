import { OCTOPUS_PATH } from '../../login/src/logo'
import { APP_NAMES, type AppId } from './apps'
import { FOLDERS, ORGS, PEOPLE, type Doc, type OrgSlug, type Person } from './library'
import type { Connection, Event, OrgSettings } from './registry'

export const esc = (value: unknown) =>
  String(value).replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

const STYLE = `:root{color-scheme:light dark;--bg:#f6f5f7;--card:#fff;--text:#1c1a20;--soft:#5f5a68;--line:#dcd8e0;--pink:#c4284a;--on:#fff}
@media(prefers-color-scheme:dark){:root{--bg:#141217;--card:#1e1b22;--text:#f3f0f5;--soft:#b3acbb;--line:#3a3540;--pink:#ff8297;--on:#1c1a20}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:16px/1.5 system-ui,sans-serif}
main{max-width:640px;margin:0 auto;padding:32px 20px 64px}main.wide{max-width:920px}
header{display:flex;align-items:center;gap:10px;font-weight:600;margin-bottom:24px}svg{width:28px;height:30px}
.test{margin-left:auto;font-size:13px;font-weight:500;color:var(--soft);border:1px solid var(--line);border-radius:99px;padding:2px 10px}
section{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:20px;margin:0 0 16px}
h1{font-size:24px;line-height:1.25;margin:0 0 8px}h2{font-size:17px;margin:0 0 8px}p{margin:0 0 12px}.soft{color:var(--soft)}
label{display:block;margin:8px 0}input[type=password]{width:100%;font:inherit;padding:10px;border:1px solid var(--soft);border-radius:8px;background:var(--bg);color:var(--text)}
button{font:inherit;font-weight:600;padding:10px 16px;min-height:44px;border-radius:8px;border:1px solid var(--soft);background:transparent;color:var(--text);cursor:pointer}
button.main{background:var(--pink);border-color:var(--pink);color:var(--on)}a{color:var(--pink)}:focus-visible{outline:3px solid var(--pink);outline-offset:2px}
.row{display:flex;gap:10px;flex-wrap:wrap}.item{border-top:1px solid var(--line);padding:12px 0;overflow-wrap:anywhere}.warn{border-left:4px solid var(--pink);padding-left:12px}code{overflow-wrap:anywhere}`

export const PAGE_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'"
}

export function shell(title: string, body: string, wide = false): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><style>${STYLE}</style></head><body><main${wide ? ' class="wide"' : ''}><header><svg viewBox="0 0 770 811" aria-hidden="true"><path fill="#F24E6E" d="${OCTOPUS_PATH}"/></svg>Pintella™<span class="test">Test, made-up files only</span></header>${body}</main></body></html>`
}

export function messagePage(title: string, text: string, extra = ''): string {
  return shell(title, `<section><h1>${esc(title)}</h1><p>${esc(text)}</p>${extra}</section>`)
}

export function homePage(origin: string, person: Person | null): string {
  const orgs = (Object.keys(ORGS) as OrgSlug[])
    .map(
      (org) =>
        `<div class="item"><strong>${esc(ORGS[org])}</strong><br><code>${esc(origin)}/o/${org}/mcp</code>${person?.groups[org]?.includes('owner') ? `<br><a href="/o/${org}/connections">Manage connected apps</a>` : ''}</div>`
    )
    .join('')
  const who = person
    ? `<p>Signed in as <strong>${esc(person.name)}</strong>.</p><form method="post" action="/sign-out"><button>Switch person</button></form>`
    : '<p><a href="/sign-in">Sign in</a></p>'
  return shell(
    'Knowledge test service',
    `<section><h1>Knowledge test service</h1><p>This service tests how Claude and ChatGPT can read an organization's Knowledge. Every organization, person and file here is made up.</p>${who}</section><section><h2>Addresses to add in an AI app</h2>${orgs}</section>`
  )
}

export function signInPage(next: string, error = ''): string {
  const people = PEOPLE.map(
    (person, index) =>
      `<label><input type="radio" name="person" value="${person.id}"${index === 0 ? ' checked' : ''}> ${esc(person.name)}</label>`
  ).join('')
  return shell(
    'Sign in to the test',
    `<section><h1>Sign in to the test</h1><p class="soft">This is not your Pintella™ sign-in. Do not enter a real password.</p>${error ? `<p class="warn" role="alert">${esc(error)}</p>` : ''}<form method="post" action="/sign-in"><input type="hidden" name="next" value="${esc(next)}"><label>Test passcode<input type="password" name="passcode" required autocomplete="off"></label><fieldset style="border:0;padding:0;margin:16px 0"><legend><strong>Who are you in this test?</strong></legend>${people}</fieldset><button class="main">Continue</button></form></section>`
  )
}

export const switchPerson = (next: string) =>
  `<form method="post" action="/sign-out"><input type="hidden" name="next" value="${esc(next)}"><button>Use another person</button></form>`

export type ConsentView = {
  app: AppId
  org: OrgSlug
  person: Person
  handle: string
  clientName: string
  redirectHost: string
  folders: string[]
  /** This page's own address, to come back to after switching person. */
  here: string
}

export function consentPage(view: ConsentView): string {
  const org = esc(ORGS[view.org])
  const local = view.app === 'local'
  const title = local
    ? `Let an app on this computer read ${ORGS[view.org]}'s Knowledge?`
    : `Let ${APP_NAMES[view.app]} read ${ORGS[view.org]}'s Knowledge?`
  const from = local
    ? `<p class="warn"><strong>Continue only if you just started this yourself.</strong> The app calls itself "${esc(view.clientName)}", and that name cannot be checked.</p>`
    : `<p>Checked: access goes to <strong>${esc(view.redirectHost)}</strong>.</p>`
  return shell(
    title,
    `<section><h1>${esc(title)}</h1><p>You are signed in as <strong>${esc(view.person.name)}</strong>.</p>${from}
<h2>It can</h2><p>Search and read the files you can see in: ${view.folders.map(esc).join(', ') || 'no folders yet'}.</p>
<h2>It cannot</h2><p>Change or delete files, see folders that ${org} keeps out of outside apps, or see your private library.</p>
<p class="soft">What it reads leaves Pintella™ and follows that app's own rules. Access ends after 90 days, or after 30 days without use.</p>
<form method="post" action="/authorize" class="row"><input type="hidden" name="handle" value="${esc(view.handle)}"><input type="hidden" name="person" value="${view.person.id}"><button class="main" name="decision" value="approve">Allow</button><button name="decision" value="deny">Cancel</button></form></section>
${switchPerson(view.here)}`
  )
}

export function sourcePage(org: OrgSlug, folder: string, doc: Doc, page: number): string {
  const body = doc.pages
    .map(
      (text, index) =>
        `<div class="item" id="page-${index + 1}"><strong>Page ${index + 1}${index + 1 === page ? ' (the page the answer used)' : ''}</strong><p>${esc(text)}</p></div>`
    )
    .join('')
  return shell(
    doc.title,
    `<section><p class="soft">${esc(ORGS[org])} / ${esc(folder)}</p><h1>${esc(doc.title)}</h1><p class="soft">Changed ${esc(doc.changed)}</p>${body}</section>`
  )
}

const when = (at: number) => `${new Date(at).toISOString().slice(0, 16).replace('T', ' ')} UTC`

export function connectionsPage(
  org: OrgSlug,
  settings: OrgSettings,
  connections: Connection[],
  events: Event[]
): string {
  const action = `action="/o/${org}/connections"`
  const rows = connections
    .map(
      (row) =>
        `<div class="item"><strong>${esc(APP_NAMES[row.app])}</strong>, ${esc(row.person)}<br><span class="soft">Connected ${when(row.createdAt)}, last used ${when(row.lastUsedAt)}, ${row.requests} requests<br>${esc(row.clientId)}</span><form method="post" ${action}><input type="hidden" name="id" value="${esc(row.id)}"><button name="do" value="disconnect" aria-label="Disconnect ${esc(APP_NAMES[row.app])} for ${esc(row.person)}">Disconnect</button></form></div>`
    )
    .join('')
  const check = (name: string, value: string, on: boolean, text: string) =>
    `<label><input type="checkbox" name="${name}" value="${esc(value)}"${on ? ' checked' : ''}> ${esc(text)}</label>`
  const folders = FOLDERS.filter((folder) => folder.org === org)
    .map((folder) => check('keptOut', folder.id, settings.keptOut.includes(folder.id), folder.name))
    .join('')
  const people = PEOPLE.filter((person) => person.groups[org])
    .map((person) => check('blocked', person.id, settings.blocked.includes(person.id), person.name))
    .join('')
  const log = events
    .map(
      (event) =>
        `<div class="item"><span class="soft">${when(event.at)}, ${esc(event.who)}</span><br>${esc(event.what)}</div>`
    )
    .join('')
  return shell(
    `Connected apps, ${ORGS[org]}`,
    `<h1>Connected apps, ${esc(ORGS[org])}</h1><section><h2>Connections</h2>${rows || '<p class="soft">Nothing is connected.</p>'}</section>
<section><h2>Rules</h2><form method="post" ${action}>${check('on', '1', settings.on, 'Allow outside AI apps')}${check('local', '1', settings.local, 'Allow apps on a computer, such as Claude Code')}<h2>Keep out of outside apps</h2>${folders}<h2>People who may not connect</h2>${people}<p class="soft">Turning something off ends its connections at once. Turning it on again does not bring them back.</p><button class="main" name="do" value="save">Save</button></form></section>
<section><h2>What the apps sent</h2>${log || '<p class="soft">Nothing yet.</p>'}</section>`,
    true
  )
}
