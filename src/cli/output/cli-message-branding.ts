// OctoTEK: CLI results carry app-written notes (message, reason, nextSteps …) that agents repeat to people.
// Only those keys are branded: terminal output, page text, files and names are the user's data and stay as they are.
import { brandAgentProse } from '../../shared/branding/product-brand'
import { reportCliError as reportUpstreamCliError } from './cli-error'

export { cliErrorCode } from './cli-error'

const APP_MESSAGE_KEYS = new Set([
  'message',
  'reason',
  'note',
  'notes',
  'hint',
  'hints',
  'nextSteps',
  'detail',
  'warning',
  'warnings',
  'guidance'
])

export function brandCliMessages<T>(value: T): T {
  return brandValue(value, false) as T
}

function brandValue(value: unknown, inMessage: boolean): unknown {
  if (typeof value === 'string') {
    return inMessage ? brandAgentProse(value) : value
  }
  if (Array.isArray(value)) {
    let changed = false
    const next = value.map((item) => {
      const branded = brandValue(item, inMessage)
      changed ||= branded !== item
      return branded
    })
    return changed ? next : value
  }
  if (value !== null && typeof value === 'object' && isPlainObject(value)) {
    let changed = false
    const next: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value)) {
      const branded = brandValue(item, inMessage || APP_MESSAGE_KEYS.has(key))
      changed ||= branded !== item
      next[key] = branded
    }
    return changed ? next : value
  }
  return value
}

function isPlainObject(value: object): boolean {
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/** Prints a CLI failure as upstream does, with "Orca" in its words read as OctoTEK: agents quote errors back to people. */
export function reportCliError(...args: Parameters<typeof reportUpstreamCliError>): void {
  const { log, error } = console
  console.log = (...parts: unknown[]) => log(...parts.map(brandPart))
  console.error = (...parts: unknown[]) => error(...parts.map(brandPart))
  try {
    reportUpstreamCliError(...args)
  } finally {
    console.log = log
    console.error = error
  }
}

function brandPart(part: unknown): unknown {
  return typeof part === 'string' ? brandAgentProse(part) : part
}
