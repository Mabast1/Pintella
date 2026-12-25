// Form actions of the AI access section (/company/:slug/ai-access).
import { OUTSIDE_NOTE_MAX } from './outside-pages'
import type { OrgDetail, OutsideChange, OutsideStore, RequestContext } from './types'
import { FormError, isUuid } from './validate'

type Done = { to: string; ok: string }
export type OutsideAction = { back: string; run: () => Promise<Done> }

/** What changed on the form since the page was made: `was...` fields hold how it was then. */
function settingsOf(form: URLSearchParams): Omit<OutsideChange, 'on'> {
  const before = form.getAll('wasKeptOut')
  const now = form.getAll('keptOut')
  if (![...before, ...now].every(isUuid)) throw new FormError('Choose departments from the list.')
  const had = new Set(before)
  const has = new Set(now)
  const local = form.get('local') === '1'
  return {
    local: local === (form.get('wasLocal') === '1') ? null : local,
    keepOut: now.filter((id) => !had.has(id)),
    letIn: before.filter((id) => !has.has(id))
  }
}

/** The action a posted form asks for; null when the path is not one. `parts` starts at the slug. */
export function outsideAction(args: {
  outside: OutsideStore
  token: string
  org: OrgDetail
  ctx: RequestContext
  form: URLSearchParams
  parts: string[]
}): OutsideAction | null {
  const { outside, token, org, ctx, form, parts } = args
  const to = `/company/${org.slug}/ai-access`
  if (parts.length !== 3) return null
  switch (parts[2]) {
    case 'request':
      return {
        back: to,
        run: async () => {
          const note = (form.get('note') ?? '').replace(/\r\n/g, '\n').trim()
          if (note.length > OUTSIDE_NOTE_MAX) {
            throw new FormError(`Keep the note under ${OUTSIDE_NOTE_MAX} characters.`)
          }
          const { staffOn } = await outside.ask(token, org.id, note, ctx)
          return {
            to,
            ok: staffOn
              ? 'OctoTEK already allows this. You can switch it on now.'
              : 'Your request was sent to OctoTEK.'
          }
        }
      }
    case 'settings':
    case 'on':
      return {
        back: to,
        run: async () => {
          const on = parts[2] === 'on'
          await outside.update(token, org.id, { on: on || null, ...settingsOf(form) }, ctx)
          return { to, ok: on ? 'Outside AI apps are on. Members can connect.' : 'Settings saved.' }
        }
      }
    case 'off':
      return {
        back: to,
        run: async () => {
          const change = { on: false, local: null, keepOut: [], letIn: [] }
          await outside.update(token, org.id, change, ctx)
          return { to, ok: 'Outside AI apps are off. Every connection has ended.' }
        }
      }
    case 'disconnect':
      return {
        back: to,
        run: async () => {
          const connection = form.get('connection')
          if (!isUuid(connection)) throw new FormError('Choose a connection from the list.')
          await outside.disconnect(token, org.id, connection, ctx)
          return { to, ok: 'Disconnected. That app can no longer read your Knowledge.' }
        }
      }
    case 'unblock':
      return {
        back: to,
        run: async () => {
          const person = form.get('person')
          if (!isUuid(person)) throw new FormError('Choose a person from the list.')
          await outside.unblock(token, org.id, person, ctx)
          return { to, ok: 'They can connect outside AI apps again.' }
        }
      }
    default:
      return null
  }
}
