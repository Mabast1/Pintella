// Plain sentences for the knowledge base actions in the audit log (kb.* from migrations 0007 to 0011).
import { escapeHtml as e } from '../pages'
import type { OrgAuditEntry } from './types'

const LEVELS: Record<string, string> = { viewer: 'Viewer', editor: 'Editor', manager: 'Manager' }

const APPS: Record<string, string> = {
  claude: 'Claude',
  chatgpt: 'ChatGPT',
  local: 'an app on a computer'
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const count = (value: unknown, one: string): string =>
  typeof value === 'number'
    ? `${value.toLocaleString('en-US')} ${value === 1 ? one : `${one}s`}`
    : ''

/** Who an access entry names, already escaped. */
function principal(values: Record<string, unknown>): string {
  const who = text(values.who)
  switch (values.principalType) {
    case 'everyone':
      return 'everyone in the organization'
    case 'group':
      return who ? `the group <strong>${e(who)}</strong>` : 'a group'
    default:
      return who ? `<strong>${e(who)}</strong>` : 'a person'
  }
}

/** The sentence after the actor's name, already escaped. Null when the action is not a knowledge one. */
export function knowledgeAuditSentence(entry: OrgAuditEntry): string | null {
  const item = `<strong>${e(entry.targetLabel ?? 'a knowledge item')}</strong>`
  const before = entry.before ?? {}
  const after = entry.after ?? {}
  // Owners and admins can manage what they are not on; the log says when they did.
  const oversight =
    after.oversight === true ? ' (as an owner or admin who is not on its access list)' : ''
  switch (entry.action) {
    case 'kb.department_created':
      return `created the knowledge department ${item}${after.open === false ? ', open only to the people listed on it' : ''}`
    case 'kb.folder_created':
      return `created the knowledge folder ${item}`
    case 'kb.item_renamed':
      return `renamed ${e(text(before.name) || 'a knowledge item')} to <strong>${e(text(after.name) || entry.targetLabel || 'a new name')}</strong> in Knowledge${oversight}`
    case 'kb.item_moved':
      return `moved ${item} to another knowledge folder${after.accessChanged === true ? ', which changed who has access to it' : ''}${oversight}`
    case 'kb.item_trashed': {
      const items =
        typeof after.items === 'number' && after.items > 1 ? count(after.items, 'item') : ''
      return `moved ${item} to the knowledge Trash${items ? ` (${e(items)})` : ''}${oversight}`
    }
    case 'kb.item_restored':
      return `restored ${item} from the knowledge Trash${oversight}`
    case 'kb.item_deleted': {
      const files = count(before.files, 'file')
      if (after.reason === 'trash_expired') {
        return `deleted ${item} from Knowledge for good after 30 days in the Trash${files ? ` (${e(files)})` : ''}`
      }
      return `deleted ${item} from Knowledge for good${files ? ` (${e(files)})` : ''}${oversight}`
    }
    case 'kb.access_shared': {
      const level = LEVELS[text(after.level)]
      return `shared ${item} with ${principal(after)}${level ? ` as ${level}` : ''}${oversight}`
    }
    case 'kb.access_removed':
      return `removed ${principal(before)} from the access list of ${item}${oversight}`
    case 'kb.access_restricted':
      return `restricted ${item} to the people and groups listed on it${oversight}`
    case 'kb.access_inherited':
      return `set ${item} to follow the access of its folder again${oversight}`
    case 'kb.import_started': {
      const parts = [count(after.files, 'file'), count(after.folders, 'new folder')].filter(Boolean)
      const source = text(after.sourceName)
      return `started an import${source ? ` of <strong>${e(source)}</strong>` : ''} into ${item}${parts.length ? ` (${e(parts.join(', '))})` : ''}`
    }
    case 'kb.oversight_viewed':
      if (!entry.targetLabel) {
        return 'looked through knowledge folders as an owner or admin, including ones they are not on'
      }
      return after.what === 'access'
        ? `looked at who has access to ${item} as an owner or admin who is not on its access list`
        : `opened ${item} as an owner or admin who is not on its access list`
    case 'kb.outside_requested':
      return 'asked OctoTEK to switch on outside AI apps'
    case 'kb.outside_allowed':
      return 'allowed outside AI apps for this organization'
    case 'kb.outside_stopped':
      return 'stopped outside AI apps for this organization, which ended every connection'
    case 'kb.outside_declined':
      return 'closed the request for outside AI apps without switching them on'
    case 'kb.outside_changed': {
      const list = (value: unknown) => {
        const names = Array.isArray(value) ? value.map(text).filter(Boolean) : []
        const more = names.length > 5 ? ` and ${names.length - 5} more` : ''
        return names.length ? `<strong>${e(names.slice(0, 5).join(', '))}</strong>${more}` : ''
      }
      const [out, back] = [list(after.keptOut), list(after.letIn)]
      const kept = [
        out && `now kept out: ${out}`,
        back && `no longer kept out: ${back}`,
        before.local !== after.local &&
          `apps on a computer ${after.local === true ? 'allowed' : 'not allowed'}`
      ]
        .filter(Boolean)
        .join('; ')
      if (before.on !== after.on) {
        return after.on === true
          ? `switched on outside AI apps${kept ? ` (${kept})` : ''}`
          : 'switched off outside AI apps, which ended every connection'
      }
      return `changed the settings for outside AI apps${kept ? ` (${kept})` : ''}`
    }
    case 'kb.outside_connected':
      return `connected ${APPS[text(after.app)] ?? 'an outside AI app'} to Knowledge`
    case 'kb.outside_disconnected': {
      const app = APPS[text(before.app)] ?? 'an outside AI app'
      return entry.targetLabel && entry.targetLabel !== entry.actorEmail
        ? `disconnected ${app} of <strong>${e(entry.targetLabel)}</strong> from Knowledge${after.blocked === true ? ' and stopped them from connecting outside AI apps again' : ''}`
        : `disconnected ${app} from Knowledge`
    }
    case 'kb.outside_unblocked':
      return `let ${item} connect outside AI apps again`
    default:
      return null
  }
}

/** Short names of the same actions for the staff console, each followed there by the item's name. */
export const KNOWLEDGE_AUDIT_NAMES: Record<string, string> = {
  'kb.department_created': 'Created the knowledge department',
  'kb.folder_created': 'Created the knowledge folder',
  'kb.item_renamed': 'Renamed the knowledge item',
  'kb.item_moved': 'Moved the knowledge item',
  'kb.item_trashed': 'Trashed the knowledge item',
  'kb.item_restored': 'Restored the knowledge item',
  'kb.item_deleted': 'Permanently deleted the knowledge item',
  'kb.access_shared': 'Shared the knowledge item',
  'kb.access_removed': 'Removed a share from the knowledge item',
  'kb.access_restricted': 'Restricted the knowledge item',
  'kb.access_inherited': 'Reset the access of the knowledge item',
  'kb.import_started': 'Started a knowledge import into',
  'kb.outside_requested': 'Requested outside AI apps',
  'kb.outside_allowed': 'Allowed outside AI apps',
  'kb.outside_stopped': 'Stopped outside AI apps',
  'kb.outside_declined': 'Closed the request for outside AI apps',
  'kb.outside_changed': 'Changed the settings for outside AI apps',
  'kb.outside_connected': 'Connected an outside AI app for',
  'kb.outside_disconnected': 'Disconnected an outside AI app of',
  'kb.outside_unblocked': 'Allowed outside AI apps again for',
  'kb.oversight_viewed': 'Used owner or admin oversight on the knowledge item'
}
