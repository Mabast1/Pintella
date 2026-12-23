// What the app itself fills in before a read or step leaves: the event, and the account it came on.
import { EVENT_VALUE } from '../../shared/bots/standing-instruction'

/** Fixed values with the event filled in; null when a run no event started needs one. */
export function withEventValue(
  value: Record<string, unknown>,
  eventValue: string | undefined
): Record<string, unknown> | null {
  let missing = false
  const fill = (entry: unknown): unknown => {
    if (entry === EVENT_VALUE) {
      missing ||= eventValue === undefined
      return eventValue
    }
    if (Array.isArray(entry)) {
      return entry.map(fill)
    }
    return typeof entry === 'object' && entry !== null
      ? Object.fromEntries(Object.entries(entry).map(([field, inner]) => [field, fill(inner)]))
      : entry
  }
  const filled = Object.fromEntries(
    Object.entries(value).map(([field, entry]) => [field, fill(entry)])
  )
  return missing ? null : filled
}

/** Google input that names no account acts in the one the event came on, not the default. */
export function withRunAccount(
  { target }: { target: { via: string } },
  run: { account?: string },
  input: Record<string, unknown>
): Record<string, unknown> {
  return target.via === 'google' && run.account && input.account === undefined
    ? { ...input, account: run.account }
    : input
}
