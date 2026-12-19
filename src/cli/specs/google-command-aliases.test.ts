import { describe, expect, it } from 'vitest'
import { normalizeCommandPositionals, parseArgs, validateCommandAndFlags } from '../arguments/args'
import { specPaths } from '../discovery/command-spec'
import { COMMAND_SPECS } from './index'

const PATHS = COMMAND_SPECS.flatMap((spec) => specPaths(spec))

function resolve(argv: string[]) {
  const parsed = normalizeCommandPositionals(COMMAND_SPECS, parseArgs(argv, PATHS, COMMAND_SPECS))
  validateCommandAndFlags(COMMAND_SPECS, parsed)
  return parsed
}

describe('Google command aliases', () => {
  // The exact commands a colleague typed in calls on 2026-12-19, each refused as unknown then.
  it.each([
    [['google', 'calendar', 'list', '--from', '2026-12-19', '--to', '2026-12-20']],
    [['google', 'calendar', 'events']],
    [['calendar', 'events']],
    [['calendar', 'list']]
  ])('%j runs calendar list', (argv) => {
    expect(resolve(argv).commandPath).toEqual(['calendar', 'list'])
  })

  it('keeps flags through the alias', () => {
    const parsed = resolve(['google', 'calendar', 'list', '--from', '2026-12-19', '--to', 'x'])
    expect(parsed.flags.get('from')).toBe('2026-12-19')
    expect(parsed.flags.get('to')).toBe('x')
  })

  it('maps positionals and existing aliases under google', () => {
    const parsed = resolve(['google', 'calendar', 'show', 'calendar:primary:event:abc'])
    expect(parsed.commandPath).toEqual(['calendar', 'get'])
    expect(parsed.flags.get('ref')).toBe('calendar:primary:event:abc')
    expect(resolve(['google', 'gmail', 'search', 'is:unread']).commandPath).toEqual([
      'gmail',
      'search'
    ])
    expect(resolve(['google', 'drive', 'list']).commandPath).toEqual(['drive', 'list'])
  })

  it('leaves the google setup commands alone', () => {
    expect(resolve(['google', 'status']).commandPath).toEqual(['google', 'status'])
  })

  it('gives every alias to exactly one command', () => {
    const seen = new Map<string, string>()
    for (const spec of COMMAND_SPECS) {
      for (const path of specPaths(spec)) {
        const key = path.join(' ')
        expect(seen.get(key) ?? spec.path.join(' ')).toBe(spec.path.join(' '))
        seen.set(key, spec.path.join(' '))
      }
    }
  })
})
