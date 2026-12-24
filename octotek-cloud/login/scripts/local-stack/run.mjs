#!/usr/bin/env node
// npm run local [-- --reset] [--seed] [--worker-port N] [--supabase-port N] [--postgrest-port N]
import { DEV_CODE, StackError, startStack } from './stack.mjs'
import { STAFF_EMAIL } from './seed.mjs'

const args = process.argv.slice(2)
const known = new Set([
  '--reset',
  '--seed',
  '--quiet',
  '--help',
  '--worker-port',
  '--supabase-port',
  '--postgrest-port'
])
const flag = (name) => args.includes(name)
function port(name, fallback) {
  const index = args.indexOf(name)
  const value = index === -1 ? fallback : Number(args[index + 1])
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    console.error(`${name} needs a port number.`)
    process.exit(2)
  }
  return value
}

const unknown = args.filter((arg, index) =>
  arg.startsWith('--') ? !known.has(arg) : !/-port$/.test(args[index - 1] ?? '')
)
if (flag('--help') || unknown.length > 0) {
  if (unknown.length > 0) console.error(`Unknown option: ${unknown.join(' ')}\n`)
  console.log(`Runs the login service against a local Postgres and PostgREST.

  npm run local                      start, keeping the data from last time
  npm run local -- --reset --seed    start from an empty database with demo data
  --seed                             add the staff member and demo organizations if they are missing
  --worker-port N                    default 8788
  --supabase-port N                  default 54331
  --postgrest-port N                 default 54332
  --quiet                            do not print PostgREST errors`)
  process.exit(unknown.length > 0 ? 2 : 0)
}

let stack
try {
  stack = await startStack({
    reset: flag('--reset'),
    withSeed: flag('--seed'),
    quiet: flag('--quiet'),
    // Kept between runs so browser sessions survive a restart of the stack.
    codeSecret: 'octotek-local-stack-code-secret-not-for-production',
    ports: {
      worker: port('--worker-port', 8788),
      supabase: port('--supabase-port', 54331),
      postgrest: port('--postgrest-port', 54332)
    }
  })
} catch (error) {
  console.error(error instanceof StackError ? `local stack: ${error.message}` : error)
  process.exit(1)
}

const lines = [
  '',
  'OctoTEK login service, local stack',
  '',
  `  Service            ${stack.publicUrl}`,
  `  Staff portal       ${stack.publicUrl}/login      (organizations: ${stack.publicUrl}/companies)`,
  `  Organization console    ${stack.publicUrl}/company`,
  `  JSON API           ${stack.publicUrl}/v1/orgs`,
  `  Supabase stand-in  ${stack.supabaseUrl}   (/rest/v1 is real PostgREST, /auth/v1 is the stand-in)`,
  `  Database           ${stack.databaseUrl}${stack.databaseCreated ? '   (new)' : ''}`,
  '',
  'Signing in',
  `  Any email address works; the code is always ${DEV_CODE}. No email is sent.`,
  `  The link an email would hold: ${stack.supabaseUrl}/__dev/last-code?email=<address>`,
  `  Staff: ${STAFF_EMAIL}, then the authenticator step also takes ${DEV_CODE}.`
]
if (stack.seeded) {
  lines.push('', 'Seeded')
  for (const organization of stack.seeded.organizations) {
    lines.push(`  ${organization.name} (${organization.slug}): ${organization.note}`)
    lines.push(`    pending invite for ${organization.pending.email}: ${organization.pending.link}`)
  }
  if (stack.seeded.organizations.length === 0) {
    lines.push('  Staff member and demo organizations were already there.')
  }
} else if (stack.databaseCreated) {
  lines.push(
    '',
    `  The database is empty: nobody is staff yet. Start with --seed to add ${STAFF_EMAIL}.`
  )
}
lines.push('', 'Ctrl+C stops everything.', '')
console.log(lines.join('\n'))

let stopping = false
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, async () => {
    if (stopping) return
    stopping = true
    console.log('\nlocal stack: stopping')
    await stack.stop()
    process.exit(0)
  })
}
