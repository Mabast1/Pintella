// HTML for outside AI apps: the AI access section of the organization console, the page that asks
// for a person's yes, and the page an app's source links open.
import { escapeHtml as e } from '../pages'
import { PRODUCT_NAME } from '../product-name'
import {
  boxPage,
  canManage,
  confirm,
  hidden,
  isAdmin,
  plural,
  shell,
  when,
  type Frame,
  type Viewer
} from './company-pages'
import type {
  OutsideAccess,
  OutsideApp,
  OutsideConnection,
  OutsideSignIn,
  SourceView
} from './types'

const NAME = e(PRODUCT_NAME)
export const OUTSIDE_NOTE_MAX = 500

const APP_NAMES: Record<OutsideApp, string> = {
  claude: 'Claude',
  chatgpt: 'ChatGPT',
  local: 'An app on a computer'
}
const MAKERS: Record<OutsideApp, string> = {
  claude: 'Anthropic',
  chatgpt: 'OpenAI',
  local: 'the AI service that app uses'
}

const appCell = (connection: OutsideConnection) =>
  connection.app === 'local'
    ? `${APP_NAMES.local}<div class="muted small">Calls itself ${e(connection.clientName)}</div>`
    : APP_NAMES[connection.app]

function connectionsSection(frame: Frame, access: OutsideAccess): string {
  const { org, viewer, now } = frame
  const base = `/company/${e(org.slug ?? '')}/ai-access`
  const admin = isAdmin(org)
  const rows = access.connections
    .map((connection) => {
      const email = connection.email ?? 'Unknown'
      const mine = connection.userId === viewer.id
      return `<tr><td class="main">${appCell(connection)}</td>
${admin ? `<td data-l="Person" class="trunc" title="${e(email)}">${e(email)}${mine ? ' <span class="pill quiet">You</span>' : ''}</td>` : ''}
<td data-l="Connected">${when(connection.createdAt, now)}</td>
<td data-l="Last used">${connection.lastUsedAt ? `${when(connection.lastUsedAt, now)} <span class="muted small">(${e(plural(connection.requests, 'request'))})</span>` : '<span class="muted">Not yet</span>'}</td>
<td class="act">${
        connection.blocks
          ? confirm({
              label: 'Disconnect',
              question: `Disconnect ${email}? All of their outside AI apps stop working, and they cannot connect one again until an owner or admin allows it.`,
              action: `${base}/disconnect`,
              fields: hidden('connection', connection.id),
              button: 'Yes, disconnect'
            })
          : `<form class="inline" method="post" action="${base}/disconnect">${hidden('connection', connection.id)}<button class="btn sm danger" type="submit">Disconnect<span class="skip"> ${e(APP_NAMES[connection.app])} of ${e(email)}</span></button></form>`
      }</td></tr>`
    })
    .join('')
  return `<section class="section"><h2>${admin ? 'Connected apps' : 'Your connected apps'}<span class="count">${access.connections.length}</span></h2>
${
  rows
    ? `<div class="panel"><table class="cards"><thead><tr><th>App</th>${admin ? '<th>Person</th>' : ''}<th>Connected</th><th>Last used</th><th class="act"><span class="skip">Actions</span></th></tr></thead><tbody>${rows}</tbody></table></div><p class="hint">A connection ends by itself after 30 days without use, and after 90 days at the latest.</p>`
    : '<div class="card empty"><strong>No apps connected</strong>An app shows up here once someone connects it.</div>'
}</section>`
}

function blockedSection(frame: Frame, access: OutsideAccess): string {
  const { org, viewer, now } = frame
  const people = access.blockedPeople ?? []
  if (!people.length) return ''
  const action = `/company/${e(org.slug ?? '')}/ai-access/unblock`
  const rows = people
    .map((person) => {
      const email = e(person.email ?? 'Unknown')
      const allowed = canManage(org) && (person.userId !== viewer.id || org.role === 'owner')
      return `<tr><td class="main trunc" title="${email}">${email}</td>
<td data-l="Since">${when(person.blockedAt, now)}</td>
<td data-l="By" class="trunc">${e(person.blockedBy ?? 'Unknown')}</td>
<td class="act">${allowed ? `<form class="inline" method="post" action="${action}">${hidden('person', person.userId)}<button class="btn sm" type="submit">Allow again<span class="skip"> for ${email}</span></button></form>` : ''}</td></tr>`
    })
    .join('')
  return `<section class="section"><h2>Not allowed to connect<span class="count">${people.length}</span></h2>
<div class="panel"><table class="cards"><thead><tr><th>Person</th><th>Since</th><th>By</th><th class="act"><span class="skip">Actions</span></th></tr></thead><tbody>${rows}</tbody></table></div><p class="hint">They still use Knowledge in ${NAME} as before.</p></section>`
}

function connectCard(address: string, localOn: boolean): string {
  return `<div class="card"><h2>Connect an app</h2><p class="lead">Add this address as a custom connector in Claude or ChatGPT, then sign in here when the app asks. Each person connects their own app and it reads only what that person can open in ${NAME}.</p>
<div class="once" style="margin-top:14px"><div class="share"><input type="text" readonly aria-label="Address for AI apps" value="${e(address)}"><button class="btn" type="button" data-copy="${e(address)}">Copy address</button></div></div>
<p class="hint">In Claude, look under Settings, Connectors. In ChatGPT, look under Settings, Apps. On a team plan, an admin of that app may have to add it first.${localOn ? ' Apps on your own computer, such as Claude Code, can use the same address.' : ''}</p></div>`
}

const ABOUT = `People can always use Knowledge in ${NAME} and through their colleagues there. This page is for reading it from other AI apps as well.`

export function outsidePage(frame: Frame, access: OutsideAccess, address: string): string {
  const { org, now } = frame
  const base = `/company/${e(org.slug ?? '')}/ai-access`
  const manage = canManage(org)
  const parts: string[] = []
  if (!access.staffOn) {
    const about = `<p class="lead">When it is on, members can connect their own Claude or ChatGPT to the Knowledge of ${e(org.name)}. The app can search and read, never change anything, and it sees only what that member can open. OctoTEK switches it on for each organization.</p>`
    const asked = access.requestedAt
      ? `<p class="hint">Requested${access.requestedBy ? ` by ${e(access.requestedBy)}` : ''} · ${when(access.requestedAt, now)}. OctoTEK will get back to you.</p>`
      : manage
        ? `<form method="post" action="${base}/request" style="margin-top:16px"><div class="stack">
<div><label for="note">What would you use it for?</label><textarea id="note" name="note" maxlength="${OUTSIDE_NOTE_MAX}" placeholder="For example: our sales team works in ChatGPT"></textarea><p class="hint">Optional. OctoTEK sees this with your request.</p></div>
<div><button class="btn primary" type="submit">Request access</button></div></div></form>`
        : '<p class="hint">An owner or admin can request it.</p>'
    parts.push(
      `<div class="card"><h2>Outside AI apps <span class="pill quiet tag">Off</span></h2>${about}${asked}</div>`
    )
  } else {
    if (access.on) {
      parts.push(
        access.blocked
          ? '<div class="card"><h2>You cannot connect apps</h2><p class="lead">An owner or admin has ended your access from outside AI apps. Ask them to allow it again.</p></div>'
          : connectCard(address, access.localOn)
      )
    } else if (access.suspended) {
      parts.push(
        '<div class="card"><h2>Outside AI apps <span class="pill quiet tag">Paused</span></h2><p class="lead">No app can read your Knowledge while the organization is suspended. Connected apps may have to connect again afterwards.</p></div>'
      )
    } else {
      parts.push(
        `<div class="card"><h2>Outside AI apps <span class="pill quiet tag">Off</span></h2><p class="lead">${isAdmin(org) ? 'No app can read your Knowledge. Members can connect one once an owner or admin switches this on.' : `This is not switched on for ${e(org.name)}.`}</p></div>`
      )
    }
    // While paused too: a connection that should not come back can be ended before that.
    if (access.on || access.suspended) parts.push(connectionsSection(frame, access))
    parts.push(blockedSection(frame, access))
    if (manage) parts.push(settingsCard(base, org.name, access))
  }
  return shell(
    frame,
    'ai-access',
    'AI access',
    `<h1>AI access</h1><p class="sub">${ABOUT}</p>${parts.join('\n')}`
  )
}

function settingsCard(base: string, orgName: string, access: OutsideAccess): string {
  const { orgOn, localOn } = access
  const all = access.departments ?? []
  const departments = all
    .map(
      (department) =>
        `<li><label><input type="checkbox" name="keptOut" value="${e(department.id)}"${department.keptOut ? ' checked' : ''}><span>Hide ${e(department.name)}</span></label></li>`
    )
    .join('')
  // People have read a check here as "share this", so an app that can find nothing says why.
  const nothingLeft =
    orgOn && all.length > 0 && all.every((department) => department.keptOut)
      ? '<p class="lead" role="status"><strong>Every department is hidden, so connected apps find nothing.</strong> Uncheck the ones they may read.</p>'
      : ''
  // How it was when this page was made, so that only what is changed here is sent on.
  const before = `${all
    .filter((department) => department.keptOut)
    .map((department) => hidden('wasKeptOut', department.id))
    .join('')}${localOn ? hidden('wasLocal', '1') : ''}`
  const form = `<div class="card"><h2>${orgOn ? 'Settings' : 'Switch it on'}</h2>${orgOn ? '' : '<p class="lead">Choose what stays out first. Then members can connect their own Claude or ChatGPT.</p>'}
<form method="post" action="${base}/${orgOn ? 'settings' : 'on'}" style="margin-top:14px">${before}
<h3 id="kept-out">Hide from outside apps</h3><p class="lead">Checked departments are hidden: no outside app can find or read anything in them, not even for people who can open them in ${NAME}. An app can read whatever else its person can open.</p>${nothingLeft}
${departments ? `<ul class="picks" style="margin-top:12px" aria-labelledby="kept-out">${departments}</ul>` : '<p class="hint">There are no departments yet.</p>'}
<h3 style="margin-top:20px">Apps on a computer</h3><p class="lead">Apps such as Claude Code run on a person's own computer, so ${NAME} cannot check who made them.${orgOn ? ' Uncheck this to end their connections.' : ''}</p>
<ul class="picks" style="margin-top:12px"><li><label><input type="checkbox" name="local" value="1"${localOn ? ' checked' : ''}><span>Allow apps on a computer</span></label></li></ul>
<button class="btn primary" type="submit">${orgOn ? 'Save settings' : 'Switch on'}</button></form></div>`
  if (!orgOn) return form
  return `${form}
<div class="card"><div class="setting"><div><h2>Switch off</h2><p class="lead">Ends every connection at once. What an app has already read stays in that person's chats there.</p></div>
${confirm({
  label: 'Switch off',
  question: `Switch off outside AI apps for ${orgName}? Everyone has to connect again if you switch it back on.`,
  action: `${base}/off`,
  button: 'Yes, switch off'
})}</div></div>`
}

// ---- the page that asks for a person's yes

const switchPerson = (viewer: Viewer, id: string) =>
  `<form method="post" action="/company/sign-out"><p class="alt">Signed in as ${e(viewer.email)}. ${hidden('next', `/connect/${id}`)}<button class="link" type="submit">Use another account</button></p></form>`

function refusalText(signIn: OutsideSignIn): string {
  const org = signIn.orgName ?? 'This organization'
  switch (signIn.refusal) {
    case 'forbidden':
      return `Guests of ${org} cannot connect outside AI apps.`
    case 'outside_blocked':
      return `An owner or admin of ${org} has ended your access from outside AI apps. Ask them to allow it again.`
    case 'app_not_allowed':
      return `${org} does not allow apps that run on a computer. An owner or admin can change that under AI access.`
    default:
      return `Outside AI apps are off for ${org}.`
  }
}

const goBack = (id: string) =>
  `<form method="post" action="/connect/${e(id)}"><button class="btn" type="submit" name="decision" value="deny">Go back to the app</button></form>`

/** Also for a person who is not in the organization, so nobody learns that it exists. */
export function connectUnavailablePage(viewer: Viewer, id: string): string {
  return boxPage(
    'This sign-in is not available',
    `<h1>This sign-in is not available</h1><p>It was already used or took longer than ten minutes, this account is not in the organization, or outside AI apps are off there.</p><p>Check that you are signed in with the right account, or start again from the AI app.</p>${switchPerson(viewer, id)}`
  )
}

export function connectPage(viewer: Viewer, signIn: OutsideSignIn): string {
  if (signIn.refusal) {
    return boxPage(
      'You cannot connect this',
      `<h1>You cannot connect this app</h1><p>${e(refusalText(signIn))}</p>${goBack(signIn.id)}${switchPerson(viewer, signIn.id)}`
    )
  }
  const app = signIn.app === 'local' ? 'an app on this computer' : APP_NAMES[signIn.app]
  const org = e(signIn.orgName ?? '')
  const action = `/connect/${e(signIn.id)}`
  const checked =
    signIn.app === 'local'
      ? `<div class="error">This app calls itself <strong>${e(signIn.clientName)}</strong>, but ${NAME} cannot check that. Allow it only if you just started connecting it yourself on this computer.</div>`
      : ''
  return boxPage(
    `Connect ${app}`,
    `<h1>Let ${e(app)} read the Knowledge of ${org}?</h1><p>Only continue if you started this yourself.</p>
${checked}
<dl class="invite-facts"><dt>It can</dt><dd>Search and read the files you can open in ${org}</dd><dt>It cannot</dt><dd>Add, change, share or delete anything${signIn.keepsSomeOut ? ', or read what your organization keeps out of outside apps' : ''}</dd><dt>Sent to</dt><dd>What it reads goes to ${e(MAKERS[signIn.app])}, under your account there</dd><dt>Returns to</dt><dd>${e(signIn.returnHost)}</dd><dt>Ends</dt><dd>After 90 days, or 30 days without use. You can disconnect it under AI access at any time.</dd></dl>
<form method="post" action="${action}">${hidden('person', viewer.id)}<button class="btn primary" type="submit" name="decision" value="allow">Allow</button><button class="btn" type="submit" name="decision" value="deny">Do not allow</button></form>
${switchPerson(viewer, signIn.id)}`
  )
}

/** A page, not a redirect: browsers refuse a redirect to another site as the answer to a form. */
export function handBackPage(to: string, allowed: boolean): string {
  return boxPage(
    allowed ? 'Almost done' : 'Not connected',
    `<h1>${allowed ? 'Almost done' : 'Nothing was connected'}</h1><p>Taking you back to the app.</p><p class="alt"><a href="${e(to)}">Continue</a> if nothing happens.</p>`,
    `<meta http-equiv="refresh" content="0;url=${e(to)}">`
  )
}

// ---- where an app's source links lead

export function sourcePage(frame: Frame, source: SourceView): string {
  const passages = source.passages
    .map(
      (passage) =>
        `<div class="card">${passage.heading ? `<h3>${e(passage.heading)}</h3>` : ''}${passage.pageFrom ? `<p class="hint">Page ${passage.pageFrom}</p>` : ''}<p style="white-space:pre-wrap;overflow-wrap:anywhere">${e(passage.content)}</p></div>`
    )
    .join('')
  return shell(
    frame,
    'overview',
    source.title,
    `<p class="sub" style="margin-bottom:4px">${e(source.path.join(' / '))}</p><h1 style="overflow-wrap:anywhere">${e(source.title)}</h1><p class="sub">The part of this file the answer came from. Open Knowledge in ${NAME} for the whole file.</p>
${passages || '<div class="card empty"><strong>Nothing to show</strong>This part of the file has changed since the answer.</div>'}`,
    true
  )
}
