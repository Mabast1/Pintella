// Form actions of the AI access section (/company/:slug/ai-access).
import { OUTSIDE_NOTE_MAX } from './outside-pages'
import type { OrgDetail, OutsideStore, RequestContext } from './types'
import { FormError, isUuid } from './validate'

type Done = { to: string; ok: string }
export type OutsideAction = { back: string; run: () => Promise<Done> }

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
          await outside.ask(token, org.id, note, ctx)
          return { to, ok: 'Your request was sent to OctoTEK.' }
        }
      }
    case 'settings':
      return {
        back: to,
        run: async () => {
          const keptOut = form.getAll('keptOut')
          if (!keptOut.every(isUuid)) throw new FormError('Choose departments from the list.')
          const on = form.get('on') === '1'
          await outside.update(
            token,
            org.id,
            { on, local: form.get('local') === '1', keptOut },
            ctx
          )
          return {
            to,
            ok: on ? 'Settings saved.' : 'Outside AI apps are off. Every connection has ended.'
          }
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
    default:
      return null
  }
}
