// Pintella: the spellings agents reach for first. In calls, colleagues typed `orca google calendar
// list` and `orca calendar events` and got "Unknown command", so they never read the calendar.
// Every Gmail, Calendar, Contacts, Drive, Docs and Sheets command also answers under `google`, and
// `calendar events` is `calendar list`. Aliases canonicalize to the real command before dispatch.
import type { CommandSpec } from '../discovery/command-spec'

const GOOGLE_SERVICES = new Set(['gmail', 'calendar', 'contacts', 'drive', 'docs', 'sheets'])

const EXTRA_ALIASES: Readonly<Record<string, string[][]>> = {
  'calendar list': [['calendar', 'events']]
}

export function withGoogleCommandAliases(spec: CommandSpec): CommandSpec {
  if (!GOOGLE_SERVICES.has(spec.path[0] ?? '')) {
    return spec
  }
  const own = [...(spec.aliases ?? []), ...(EXTRA_ALIASES[spec.path.join(' ')] ?? [])]
  const underGoogle = [spec.path, ...own].map((path) => ['google', ...path])
  return { ...spec, aliases: [...own, ...underGoogle] }
}
