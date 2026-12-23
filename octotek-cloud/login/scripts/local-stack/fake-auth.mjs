// A small stand-in for Supabase Auth (GoTrue): only the endpoints this service calls, with the
// same paths, payloads and error shapes. Users live in the same auth.users table the database
// rules read; codes, sessions and refresh tokens live in memory, so restarting signs everyone out.
// No email is sent: every code is 123456, and /__dev/last-code shows the link the email would hold.
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import pg from 'pg'
import { signJwt, verifyJwt } from './keys.mjs'

export const DEV_CODE = '123456'
const ACCESS_TTL_S = 3600
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

class AuthError extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
  }
}

const refuse = (status, code, message) => {
  throw new AuthError(status, code, message)
}

export function createFakeAuth({ databaseUrl, accessTtlSeconds = ACCESS_TTL_S }) {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 4 })
  /** session id -> { userId, aal, amr, refreshToken } */
  const sessions = new Map()
  /** refresh token -> session id */
  const refreshTokens = new Map()
  /** email -> { code, authCode, link } */
  const lastCodes = new Map()
  /** auth code -> { userId, challenge } */
  const flows = new Map()
  /** challenge id -> factor id */
  const challenges = new Map()

  const query = async (text, params) => (await pool.query(text, params)).rows

  async function userById(id) {
    const [row] = await query(
      `select id, email, raw_user_meta_data, raw_app_meta_data, created_at, last_sign_in_at,
              email_confirmed_at
         from auth.users
        where id = $1 and deleted_at is null and (banned_until is null or banned_until <= now())`,
      [id]
    )
    if (!row) {
      return null
    }
    const factors = await query(
      `select id, factor_type, status, created_at from auth.mfa_factors where user_id = $1 order by created_at`,
      [id]
    )
    return {
      id: row.id,
      aud: 'authenticated',
      role: 'authenticated',
      email: row.email,
      email_confirmed_at: row.email_confirmed_at,
      created_at: row.created_at,
      last_sign_in_at: row.last_sign_in_at,
      app_metadata: { provider: 'email', providers: ['email'], ...row.raw_app_meta_data },
      user_metadata: row.raw_user_meta_data ?? {},
      factors
    }
  }

  async function findOrCreateUser(email) {
    const [existing] = await query(`select id from auth.users where lower(email) = $1`, [email])
    if (existing) {
      return existing.id
    }
    const id = randomUUID()
    await query(`insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now())`, [
      id,
      email
    ])
    await query(
      `insert into auth.identities (user_id, provider, identity_data) values ($1, 'email', $2)`,
      [id, JSON.stringify({ email, sub: id })]
    )
    return id
  }

  function mint(sessionId, user) {
    const session = sessions.get(sessionId)
    const now = Math.floor(Date.now() / 1000)
    const accessToken = signJwt({
      iss: 'octotek-local/auth/v1',
      aud: 'authenticated',
      sub: user.id,
      email: user.email,
      role: 'authenticated',
      aal: session.aal,
      amr: session.amr,
      session_id: sessionId,
      is_anonymous: false,
      iat: now,
      exp: now + accessTtlSeconds
    })
    refreshTokens.delete(session.refreshToken)
    session.refreshToken = randomBytes(18).toString('base64url')
    refreshTokens.set(session.refreshToken, sessionId)
    return {
      access_token: accessToken,
      token_type: 'bearer',
      expires_in: accessTtlSeconds,
      expires_at: now + accessTtlSeconds,
      refresh_token: session.refreshToken,
      user
    }
  }

  async function startSession(userId, method) {
    const user = (await userById(userId)) ?? refuse(400, 'user_not_found', 'User not found')
    await query(`update auth.users set last_sign_in_at = now() where id = $1`, [userId])
    const sessionId = randomUUID()
    sessions.set(sessionId, {
      userId,
      aal: 'aal1',
      amr: [{ method, timestamp: Math.floor(Date.now() / 1000) }],
      refreshToken: ''
    })
    return mint(sessionId, user)
  }

  /** The session and user behind a bearer token, the way GoTrue checks one. */
  async function signedIn(request) {
    const token = (request.headers.authorization ?? '').replace(/^Bearer\s+/i, '')
    const claims = verifyJwt(token)
    if (!claims || claims.role !== 'authenticated' || typeof claims.sub !== 'string') {
      refuse(403, 'bad_jwt', 'invalid JWT: unable to parse or verify signature')
    }
    const session = sessions.get(claims.session_id)
    if (!session || session.userId !== claims.sub) {
      refuse(403, 'session_not_found', 'Session from session_id claim in JWT does not exist')
    }
    const user =
      (await userById(claims.sub)) ??
      refuse(403, 'user_not_found', 'User from sub claim in JWT does not exist')
    return { sessionId: claims.session_id, session, user }
  }

  const routes = {
    async 'POST /otp'({ body, url }) {
      const email = String(body.email ?? '')
        .trim()
        .toLowerCase()
      if (!EMAIL.test(email) || email.length > 254) {
        refuse(400, 'validation_failed', 'Unable to validate email address: invalid format')
      }
      const userId = await findOrCreateUser(email)
      const authCode = randomUUID()
      flows.set(authCode, { userId, challenge: String(body.code_challenge ?? '') })
      const redirectTo = url.searchParams.get('redirect_to')
      let link = null
      if (redirectTo) {
        const back = new URL(redirectTo)
        back.searchParams.set('code', authCode)
        link = back.toString()
      }
      lastCodes.set(email, { code: DEV_CODE, authCode, link })
      return {}
    },

    async 'POST /verify'({ body }) {
      const email = String(body.email ?? '')
        .trim()
        .toLowerCase()
      const sent = lastCodes.get(email)
      if (body.type !== 'email' || !sent || String(body.token ?? '') !== sent.code) {
        refuse(403, 'otp_expired', 'Token has expired or is invalid')
      }
      lastCodes.delete(email)
      flows.delete(sent.authCode)
      return startSession(await findOrCreateUser(email), 'otp')
    },

    async 'POST /token'({ body, url }) {
      const grant = url.searchParams.get('grant_type')
      if (grant === 'pkce') {
        const flow = flows.get(String(body.auth_code ?? ''))
        const challenge = createHash('sha256')
          .update(String(body.code_verifier ?? ''))
          .digest('base64url')
        if (!flow) {
          refuse(404, 'flow_state_not_found', 'invalid flow state, no valid flow state found')
        }
        if (flow.challenge !== challenge) {
          refuse(
            400,
            'bad_code_verifier',
            'code challenge does not match previously saved code verifier'
          )
        }
        flows.delete(body.auth_code)
        return startSession(flow.userId, 'otp')
      }
      if (grant === 'refresh_token') {
        const sessionId = refreshTokens.get(String(body.refresh_token ?? ''))
        const session = sessionId ? sessions.get(sessionId) : null
        const user = session ? await userById(session.userId) : null
        if (!session || !user) {
          refuse(400, 'refresh_token_not_found', 'Invalid Refresh Token: Refresh Token Not Found')
        }
        return mint(sessionId, user)
      }
      return refuse(400, 'invalid_request', 'unsupported_grant_type')
    },

    async 'GET /user'({ request }) {
      return (await signedIn(request)).user
    },

    async 'PUT /user'({ request, body }) {
      const { user } = await signedIn(request)
      const data = body.data && typeof body.data === 'object' ? body.data : {}
      await query(
        `update auth.users set raw_user_meta_data = raw_user_meta_data || $2::jsonb where id = $1`,
        [user.id, JSON.stringify(data)]
      )
      return userById(user.id)
    },

    async 'POST /logout'({ request }) {
      const { sessionId, session } = await signedIn(request)
      refreshTokens.delete(session.refreshToken)
      sessions.delete(sessionId)
      return null
    },

    async 'POST /factors'({ request, body }) {
      const { user } = await signedIn(request)
      if (body.factor_type !== 'totp') {
        refuse(400, 'validation_failed', 'factor_type needs to be totp')
      }
      const [factor] = await query(
        `insert into auth.mfa_factors (user_id, factor_type, status) values ($1, 'totp', 'unverified') returning id`,
        [user.id]
      )
      const secret = 'LOCALSTACKUSECODE123456'
      const text = `Local stack: the code is always ${DEV_CODE}`
      return {
        id: factor.id,
        type: 'totp',
        friendly_name: body.friendly_name ?? null,
        totp: {
          qr_code: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 80"><rect width="320" height="80" fill="#fff"/><text x="12" y="46" font-family="monospace" font-size="14">${text}</text></svg>`,
          secret,
          uri: `otpauth://totp/OctoTEK%20local:${encodeURIComponent(user.email ?? '')}?secret=${secret}`
        }
      }
    },

    async 'DELETE /factors/:id'({ request, id }) {
      const { user } = await signedIn(request)
      await query(`delete from auth.mfa_factors where id = $1 and user_id = $2`, [id, user.id])
      return { id }
    },

    async 'POST /factors/:id/challenge'({ request, id }) {
      const { user } = await signedIn(request)
      const [factor] = await query(
        `select id from auth.mfa_factors where id = $1 and user_id = $2`,
        [id, user.id]
      )
      if (!factor) {
        refuse(404, 'mfa_factor_not_found', 'Factor not found')
      }
      const challengeId = randomUUID()
      challenges.set(challengeId, id)
      return { id: challengeId, type: 'totp', expires_at: Math.floor(Date.now() / 1000) + 300 }
    },

    async 'POST /factors/:id/verify'({ request, id, body }) {
      const { sessionId, session, user } = await signedIn(request)
      if (challenges.get(String(body.challenge_id ?? '')) !== id) {
        refuse(
          400,
          'mfa_challenge_expired',
          'MFA challenge has expired, verify against another challenge or create a new challenge.'
        )
      }
      if (String(body.code ?? '') !== DEV_CODE) {
        refuse(422, 'mfa_verification_failed', 'Invalid TOTP code entered')
      }
      challenges.delete(body.challenge_id)
      await query(
        `update auth.mfa_factors set status = 'verified' where id = $1 and user_id = $2`,
        [id, user.id]
      )
      session.aal = 'aal2'
      session.amr = [{ method: 'totp', timestamp: Math.floor(Date.now() / 1000) }, ...session.amr]
      return mint(sessionId, await userById(user.id))
    },

    async 'GET /authorize'() {
      return refuse(
        501,
        'provider_disabled',
        'GitHub and Google sign-in are not part of the local stack. Use the email code.'
      )
    }
  }

  function match(method, path) {
    const factor = /^\/factors\/([0-9a-f-]{36})(\/challenge|\/verify)?$/.exec(path)
    if (factor) {
      return { run: routes[`${method} /factors/:id${factor[2] ?? ''}`], id: factor[1] }
    }
    return { run: routes[`${method} ${path}`] }
  }

  return {
    /** Answers one request whose path has had /auth/v1 taken off. */
    async handle(request, response, url, rawBody) {
      const { run, id } = match(request.method, url.pathname.replace(/\/+$/, ''))
      const send = (status, value) => {
        const text = value === null ? '' : JSON.stringify(value)
        response.writeHead(status, text ? { 'content-type': 'application/json' } : {})
        response.end(text)
      }
      if (!run) {
        return send(404, {
          code: 404,
          error_code: 'not_found',
          msg: 'Not found in the local auth stand-in'
        })
      }
      try {
        let body = {}
        if (rawBody.length > 0) {
          body = JSON.parse(rawBody.toString('utf8'))
        }
        const result = await run({
          request,
          url,
          body: body && typeof body === 'object' ? body : {},
          id
        })
        send(result === null ? 204 : 200, result)
      } catch (error) {
        if (error instanceof AuthError) {
          return send(error.status, {
            code: error.status,
            error_code: error.code,
            msg: error.message
          })
        }
        if (error instanceof SyntaxError) {
          return send(400, {
            code: 400,
            error_code: 'bad_json',
            msg: 'Could not parse request body as JSON'
          })
        }
        console.error('local auth stand-in:', error.message)
        send(500, { code: 500, error_code: 'unexpected_failure', msg: 'Unexpected failure' })
      }
    },
    /** What the email would have held: the code and the sign-in link. Null when none was sent. */
    lastCode(email) {
      const sent = lastCodes.get(
        String(email ?? '')
          .trim()
          .toLowerCase()
      )
      return sent ? { code: sent.code, link: sent.link } : null
    },
    async close() {
      await pool.end()
    }
  }
}
