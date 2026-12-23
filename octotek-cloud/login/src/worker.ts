import { readLoginConfig } from './config'
import { createHandler } from './handler'
import { createSupabaseArtifactStore, createSupabaseAuth, createSupabaseStore } from './supabase'
import { createSupabaseAdminStore, createSupabaseMfa } from './admin-supabase'
import { isR2Bucket, r2ResourceFiles } from './resources'
import { createResendMailer } from './orgs/mailer'
import { createSupabaseOrgStore, createSupabaseStaffOrgStore } from './orgs/supabase-store'

/** Text settings, plus the RESOURCES R2 bucket binding (see wrangler.toml). */
type Env = Record<string, unknown>

type Handle = ReturnType<typeof createHandler>

let cached: { env: Env; handle: Handle } | undefined

function handlerFor(env: Env) {
  if (!cached || cached.env !== env) {
    const config = readLoginConfig(env as Record<string, string | undefined>)
    cached = {
      env,
      handle: createHandler({
        config,
        auth: createSupabaseAuth(config),
        store: createSupabaseStore(config),
        artifacts: createSupabaseArtifactStore(config),
        admin: {
          mfa: createSupabaseMfa(config),
          store: createSupabaseAdminStore(config),
          resources: isR2Bucket(env.RESOURCES) ? r2ResourceFiles(env.RESOURCES) : undefined
        },
        orgs: config.orgsEnabled
          ? {
              store: createSupabaseOrgStore(config),
              staff: createSupabaseStaffOrgStore(config),
              mailer: config.resendApiKey
                ? createResendMailer({ apiKey: config.resendApiKey, from: config.inviteFrom })
                : undefined
            }
          : undefined
      })
    }
  }
  return cached.handle
}

// Cloudflare Workers entry point (see wrangler.toml).
export default {
  async fetch(
    request: Request,
    env: Env,
    ctx?: { waitUntil(work: Promise<unknown>): void }
  ): Promise<Response> {
    let handle: Handle
    try {
      handle = handlerFor(env)
    } catch (error) {
      // A missing setting names itself, so setup mistakes are easy to spot from a browser.
      const message = error instanceof Error ? error.message : 'misconfigured'
      return new Response(JSON.stringify({ error: message }), {
        status: 500,
        headers: { 'content-type': 'application/json' }
      })
    }
    return handle(request, ctx ? (work) => ctx.waitUntil(work) : undefined)
  }
}
