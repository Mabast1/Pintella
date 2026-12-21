// The meetings service: the desktop's /v1/meetings routes, the tile Recall's bots show as their
// camera, Recall's webhooks, and the inbox of every colleague address. See README.md.
import { EmailMessage } from 'cloudflare:email'
import fontData from '../assets/outfit.woff2'
import monoData from '../assets/mono.woff2'
import { JwksCache, verifyEs256 } from '../../connector/src/crypto'
import type { AccountContext } from './account-object'
import { readServiceConfig, type Env, type ServiceConfig } from './env'
import { senderVerified } from './mail-auth'
import { PRODUCT_NAME } from './product-name'
import { verifyRecallWebhook } from './recall'
import { tilePage } from './tile-page'
import {
  readToken,
  type BrowserClaims,
  type RealtimeClaims,
  type StageClaims,
  type TileClaims
} from './tokens'
import { connectPage } from './connect-page'
import { stagePage } from './stage-page'
import type { RecallTranscriptEvent } from './transcript'
import { isPlanId } from './demo-plans'
import { isBotId, parseAccountInput, parseColleagueInput, parseJoinInput } from './validate'
import { elevenLabsSpeaker } from './voice-speech'
import { isVoiceId } from './voices'

/** Tokens the login service gives the desktop for the cloud connectors. */
const DESKTOP_AUDIENCE = 'orca-connector'
const MAX_JSON_BYTES = 64 * 1024
const MAX_MAIL_BYTES = 8 * 1024 * 1024

function json(status: number, body?: unknown): Response {
  return body === undefined
    ? new Response(null, { status })
    : new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
      })
}

const notFound = () => json(404, { error: 'not_found' })

let jwks: { url: string; cache: JwksCache } | null = null
function jwksFor(url: string): JwksCache {
  if (jwks?.url !== url) {
    jwks = { url, cache: new JwksCache(url) }
  }
  return jwks.cache
}

/** The signed-in account calling, from a bearer token (or ?token= for the live socket). */
async function caller(request: Request, config: ServiceConfig, url: URL): Promise<string | null> {
  const header = /^Bearer\s+(.+)$/i.exec(request.headers.get('authorization') ?? '')?.[1]?.trim()
  const token =
    header ?? (url.pathname === '/v1/meetings/live' ? url.searchParams.get('token') : null)
  if (!token) {
    return null
  }
  const claims = await verifyEs256(token, jwksFor(config.loginJwksUrl), {
    issuer: config.loginIssuer,
    audience: DESKTOP_AUDIENCE,
    nowMs: Date.now()
  })
  return typeof claims?.sub === 'string' && claims.sub ? claims.sub : null
}

async function readJson(request: Request): Promise<unknown> {
  const text = await request.text()
  if (text.length > MAX_JSON_BYTES) {
    throw Object.assign(new Error('too large'), { status: 413 })
  }
  return text ? JSON.parse(text) : undefined
}

function accounts(env: Env, account: string) {
  return env.ACCOUNTS.get(env.ACCOUNTS.idFromName(account))
}

function directory(env: Env) {
  return env.DIRECTORY.get(env.DIRECTORY.idFromName('global'))
}

function answer<T>(
  result: { ok: true; value: T } | { ok: false; status: number; error: string }
): Response {
  return result.ok ? json(200, result.value) : json(result.status, { error: result.error })
}

async function desktopRoute(
  env: Env,
  request: Request,
  url: URL,
  config: ServiceConfig
): Promise<Response> {
  const account = await caller(request, config, url)
  if (!account) {
    return json(401, { error: 'invalid_token' })
  }
  const stub = accounts(env, account)
  const context: AccountContext = { account, config }
  const path = url.pathname.slice('/v1/meetings'.length) || '/'
  const method = request.method

  if (path === '/live') {
    if (request.headers.get('upgrade') !== 'websocket') {
      return json(426, { error: 'upgrade_required' })
    }
    await stub.account(context)
    const forwarded = new Request(request.url, { headers: request.headers })
    forwarded.headers.set('x-meetings-socket', 'desktop')
    return stub.fetch(forwarded)
  }
  if (path === '/account') {
    if (method === 'GET') {
      return json(200, { account: await stub.account(context), mailDomain: config.mailDomain })
    }
    if (method === 'PUT') {
      const input = parseAccountInput(await readJson(request))
      return input.ok
        ? json(200, await stub.saveAccount(context, input.value))
        : json(400, { error: input.error })
    }
  }
  const voice = /^\/voices\/([\w]+)\/preview$/.exec(path)
  if (voice && method === 'GET') {
    return voicePreview(env, voice[1]!, url.searchParams.get('name') ?? '')
  }
  if (path === '/colleagues' && method === 'GET') {
    return json(200, { colleagues: await stub.colleagues(context) })
  }
  const still = /^\/colleagues\/([^/]+)\/still$/.exec(path)
  if (still && method === 'PUT') {
    const botId = decodeURIComponent(still[1]!)
    if (!isBotId(botId)) {
      return json(400, { error: 'invalid_colleague' })
    }
    if (Number(request.headers.get('content-length') ?? '0') > 1024 * 1024) {
      return json(413, { error: 'jpeg_up_to_1mb' })
    }
    return answer(await stub.saveStill(context, botId, await request.arrayBuffer()))
  }
  const colleague = /^\/colleagues\/([^/]+)(\/avatar)?$/.exec(path)
  if (colleague) {
    const botId = decodeURIComponent(colleague[1]!)
    if (!isBotId(botId)) {
      return json(400, { error: 'invalid_colleague' })
    }
    if (colleague[2] && method === 'PUT') {
      const length = Number(request.headers.get('content-length') ?? '0')
      if (length > 1024 * 1024) {
        return json(413, { error: 'png_up_to_1mb' })
      }
      return answer(await stub.saveAvatar(context, botId, await request.arrayBuffer()))
    }
    if (!colleague[2] && method === 'PUT') {
      const input = parseColleagueInput(await readJson(request))
      return input.ok
        ? answer(await stub.saveColleague(context, botId, input.value))
        : json(400, { error: input.error })
    }
    if (!colleague[2] && method === 'DELETE') {
      await stub.removeColleague(context, botId)
      return json(204)
    }
  }
  if (path === '/' && method === 'GET') {
    return json(200, { meetings: await stub.meetings(context) })
  }
  if (path === '/' && method === 'DELETE') {
    return json(200, { removed: await stub.removeAll(context) })
  }
  if (path === '/' && method === 'POST') {
    const input = parseJoinInput(await readJson(request), Date.now())
    return input.ok
      ? answer(await stub.join(context, input.value))
      : json(400, { error: input.error })
  }
  if (path === '/browsers' && method === 'GET') {
    return json(200, { browsers: await stub.browserDevices(context) })
  }
  if (path === '/browsers' && method === 'POST') {
    return json(200, await stub.browserPair(context))
  }
  if (path === '/browsers/preferred' && method === 'PUT') {
    const body = (await readJson(request)) as { device?: unknown } | null
    const device = body?.device ?? null
    if (device !== null && (typeof device !== 'string' || !/^[\w-]{8,64}$/.test(device))) {
      return json(400, { error: 'invalid_browser' })
    }
    await stub.browserPrefer(context, device)
    return json(204)
  }
  const browser = /^\/browsers\/([\w-]{8,64})$/.exec(path)
  if (browser && method === 'DELETE') {
    return (await stub.browserRemove(context, browser[1]!)) ? json(204) : notFound()
  }
  const plans = /^\/colleagues\/([^/]+)\/demos(?:\/([^/]+))?$/.exec(path)
  if (plans) {
    const botId = decodeURIComponent(plans[1]!)
    const id = plans[2] ? decodeURIComponent(plans[2]) : null
    if (!isBotId(botId) || (id !== null && !isPlanId(id))) {
      return json(400, { error: 'invalid_demo' })
    }
    if (!id && method === 'GET') {
      return answer(await stub.demoPlans(context, botId))
    }
    if (id && method === 'PUT') {
      return answer(await stub.saveDemoPlan(context, botId, id, await readJson(request)))
    }
    if (id && method === 'DELETE') {
      return (await stub.removeDemoPlan(context, botId, id)) ? json(204) : notFound()
    }
    return json(405, { error: 'method_not_allowed' })
  }
  const stageAction = /^\/([\w-]{8,80})\/stage\/([^/]+)\/(browser|demo|rehearse)$/.exec(path)
  if (stageAction && method === 'POST') {
    const meetingId = stageAction[1]!
    const botId = decodeURIComponent(stageAction[2]!)
    if (!isBotId(botId)) {
      return json(400, { error: 'invalid_colleague' })
    }
    const body = await readJson(request)
    if (stageAction[3] === 'browser') {
      return answer(await stub.stageBrowse(context, meetingId, botId, body))
    }
    const input = (body ?? {}) as { id?: unknown; question?: unknown; fresh?: unknown }
    if (stageAction[3] === 'demo') {
      return typeof input.id === 'string' && isPlanId(input.id)
        ? answer(await stub.stageStartDemo(context, meetingId, botId, input.id))
        : json(400, { error: 'invalid_demo' })
    }
    const question = typeof input.question === 'string' ? input.question.trim() : ''
    return question
      ? answer(await stub.stageRehearse(context, meetingId, botId, question, input.fresh === true))
      : json(400, { error: 'question_required' })
  }
  const stageMatch = /^\/([\w-]{8,80})\/stage\/([^/]+)(\/control)?$/.exec(path)
  if (stageMatch) {
    const meetingId = stageMatch[1]!
    const botId = decodeURIComponent(stageMatch[2]!)
    if (!isBotId(botId)) {
      return json(400, { error: 'invalid_colleague' })
    }
    if (!stageMatch[3] && method === 'GET') {
      return answer(await stub.stageGet(context, meetingId, botId))
    }
    if (!stageMatch[3] && method === 'PUT') {
      const body = (await readJson(request)) as
        | { scenes?: unknown; mode?: unknown; index?: unknown }
        | undefined
      const index = Number(body?.index)
      return answer(
        await stub.stageShow(
          context,
          meetingId,
          botId,
          body?.scenes,
          body?.mode === 'append' ? 'append' : 'replace',
          Number.isInteger(index) ? index : undefined
        )
      )
    }
    if (stageMatch[3] && method === 'POST') {
      const body = (await readJson(request)) as { action?: unknown; index?: unknown } | undefined
      const index = Number(body?.index)
      const action =
        body?.action === 'go' && Number.isInteger(index)
          ? ({ kind: 'go', index } as const)
          : body?.action === 'stop'
            ? ({ kind: 'stop' } as const)
            : body?.action === 'share'
              ? ({ kind: 'share' } as const)
              : body?.action === 'pause' || body?.action === 'resume'
                ? ({ kind: 'pause', paused: body.action === 'pause' } as const)
                : null
      return action
        ? answer(await stub.stageControl(context, meetingId, botId, action))
        : json(400, { error: 'invalid_action' })
    }
    return json(405, { error: 'method_not_allowed' })
  }
  const followUp = /^\/([\w-]{8,64})\/follow-up$/.exec(path)
  if (followUp && method === 'POST') {
    const body = (await readJson(request)) as { fresh?: unknown; when?: unknown } | undefined
    const when = typeof body?.when === 'string' ? body.when.trim().slice(0, 120) : ''
    return answer(await stub.followUp(context, followUp[1]!, body?.fresh === true, when))
  }
  const meeting = /^\/([\w-]{8,64})(?:\/(leave|approve|decline|me))?$/.exec(path)
  if (meeting) {
    const id = meeting[1]!
    const action = meeting[2]
    let result: unknown = null
    if (!action && method === 'GET') {
      result = await stub.meeting(context, id)
    } else if (!action && method === 'DELETE') {
      return (await stub.remove(context, id)) ? json(204) : notFound()
    } else if (action === 'leave' && method === 'POST') {
      const body = (await readJson(request)) as { botId?: unknown } | undefined
      const botId = typeof body?.botId === 'string' && isBotId(body.botId) ? body.botId : undefined
      result = await stub.leave(context, id, botId)
    } else if (action === 'me' && method === 'POST') {
      const body = (await readJson(request)) as { speaker?: unknown; mine?: unknown } | undefined
      const speaker = typeof body?.speaker === 'string' ? body.speaker.trim() : ''
      if (!speaker) {
        return json(400, { error: 'speaker_required' })
      }
      result = await stub.claimOwner(context, id, speaker, body?.mine !== false)
    } else if (action === 'approve' && method === 'POST') {
      result = await stub.approve(context, id)
    } else if (action === 'decline' && method === 'POST') {
      result = await stub.decline(context, id)
    } else {
      return json(405, { error: 'method_not_allowed' })
    }
    return result ? json(200, result) : notFound()
  }
  return notFound()
}

async function tileRoute(
  env: Env,
  request: Request,
  url: URL,
  config: ServiceConfig
): Promise<Response> {
  if (url.pathname === '/tile/font.woff2') {
    return new Response(fontData, {
      headers: {
        'content-type': 'font/woff2',
        'cache-control': 'public, max-age=604800, immutable'
      }
    })
  }
  const match = /^\/tile\/([\w-]+\.[\w-]+)(\/avatar|\/live)?$/.exec(url.pathname)
  const secret = env.TILE_SECRET
  if (!match || !secret) {
    return notFound()
  }
  const claims = await readToken<TileClaims>(secret, match[1]!)
  // Only a tile's own token: a Stage or browser token for the same colleague opens nothing here.
  if (!claims?.b || 'k' in claims) {
    return json(403, { error: 'expired' })
  }
  const stub = accounts(env, claims.a)
  if (match[2] === '/live') {
    if (request.headers.get('upgrade') !== 'websocket') {
      return json(426, { error: 'upgrade_required' })
    }
    const forwarded = new Request(request.url, { headers: request.headers })
    forwarded.headers.set('x-meetings-socket', 'tile')
    forwarded.headers.set('x-meetings-meeting', claims.m)
    forwarded.headers.set('x-meetings-bot', claims.b)
    return stub.fetch(forwarded)
  }
  if (match[2] === '/avatar') {
    const png = await stub.avatar(claims.b)
    return png
      ? new Response(png, {
          headers: { 'content-type': 'image/png', 'cache-control': 'private, max-age=600' }
        })
      : notFound()
  }
  const tile = await stub.tile(claims.m, claims.b)
  if (!tile) {
    return notFound()
  }
  const base = `${config.publicUrl}/tile/${match[1]}`
  return tilePage({
    name: tile.profile.name,
    role: tile.profile.role,
    color: tile.profile.color ?? '#ff5c8a',
    productName: PRODUCT_NAME,
    avatarUrl: tile.hasAvatar ? `${base}/avatar?v=${tile.profile.avatarRev ?? 0}` : null,
    liveUrl: `${base.replace(/^http/, 'ws')}/live`,
    fontUrl: `${config.publicUrl}/tile/font.woff2`
  })
}

async function stageRoute(
  env: Env,
  request: Request,
  url: URL,
  config: ServiceConfig
): Promise<Response> {
  if (url.pathname === '/stage/font.woff2' || url.pathname === '/stage/mono.woff2') {
    return new Response(url.pathname.endsWith('mono.woff2') ? monoData : fontData, {
      headers: {
        'content-type': 'font/woff2',
        'cache-control': 'public, max-age=604800, immutable'
      }
    })
  }
  const match = /^\/stage\/([\w-]+\.[\w-]+)(\/avatar|\/live)?$/.exec(url.pathname)
  const secret = env.TILE_SECRET
  if (!match || !secret) {
    return notFound()
  }
  const claims = await readToken<StageClaims>(secret, match[1]!)
  if (claims?.k !== 'stage' || !claims.b) {
    return json(403, { error: 'expired' })
  }
  const stub = accounts(env, claims.a)
  if (match[2] === '/live') {
    if (request.headers.get('upgrade') !== 'websocket') {
      return json(426, { error: 'upgrade_required' })
    }
    const forwarded = new Request(request.url, { headers: request.headers })
    forwarded.headers.set('x-meetings-socket', 'stage')
    forwarded.headers.set('x-meetings-meeting', claims.m)
    forwarded.headers.set('x-meetings-bot', claims.b)
    return stub.fetch(forwarded)
  }
  if (match[2] === '/avatar') {
    const png = await stub.avatar(claims.b)
    return png
      ? new Response(png, {
          headers: { 'content-type': 'image/png', 'cache-control': 'private, max-age=600' }
        })
      : notFound()
  }
  const page = await stub.stagePage(claims.m, claims.b)
  if (!page) {
    return notFound()
  }
  const base = `${config.publicUrl}/stage/${match[1]}`
  return stagePage({
    name: page.profile.name,
    color: page.profile.color ?? '#ff5c8a',
    productName: PRODUCT_NAME,
    showMark: true,
    avatarUrl: page.hasAvatar ? `${base}/avatar?v=${page.profile.avatarRev ?? 0}` : null,
    liveUrl: `${base.replace(/^http/, 'ws')}/live`,
    fontUrl: `${config.publicUrl}/stage/font.woff2`,
    monoUrl: `${config.publicUrl}/stage/mono.woff2`
  })
}

/** The Pintella™ demo extension's live socket: its token says which account and which browser. */
async function browserLive(env: Env, request: Request, url: URL): Promise<Response> {
  if (request.headers.get('upgrade') !== 'websocket') {
    return json(426, { error: 'upgrade_required' })
  }
  const token = url.searchParams.get('token') ?? ''
  const claims = env.TILE_SECRET ? await readToken<BrowserClaims>(env.TILE_SECRET, token) : null
  if (claims?.k !== 'browser' || !claims.a || !claims.d) {
    return json(403, { error: 'expired' })
  }
  const forwarded = new Request(request.url, { headers: request.headers })
  forwarded.headers.set('x-meetings-socket', 'browser')
  forwarded.headers.set('x-meetings-device', claims.d)
  return accounts(env, claims.a).fetch(forwarded)
}

type StatusWebhook = {
  event?: string
  data?: {
    data?: { code?: string; sub_code?: string | null }
    bot?: { id?: string; metadata?: Record<string, string> }
  }
}

/** Recall's workspace webhook: where each bot is (joining, in the call, done, failed). */
async function recallStatus(env: Env, request: Request): Promise<Response> {
  const body = await request.text()
  if (
    !env.RECALL_WEBHOOK_SECRET ||
    !(await verifyRecallWebhook(request.headers, body, env.RECALL_WEBHOOK_SECRET))
  ) {
    return json(401, { error: 'bad_signature' })
  }
  const event = JSON.parse(body) as StatusWebhook
  const metadata = event.data?.bot?.metadata
  const recallBotId = event.data?.bot?.id
  if (!event.event?.startsWith('bot.') || !metadata?.account || !metadata.meeting || !recallBotId) {
    return json(200, { ok: true, ignored: true })
  }
  await accounts(env, metadata.account).botStatus({
    meetingId: metadata.meeting,
    recallBotId,
    code: event.data?.data?.code ?? event.event.slice('bot.'.length),
    subCode: event.data?.data?.sub_code ?? null
  })
  return json(200, { ok: true })
}

/** A colleague introducing itself in a voice, so its owner can hear it before choosing. */
async function voicePreview(env: Env, voiceId: string, rawName: string): Promise<Response> {
  if (!env.ELEVENLABS_API_KEY) {
    return json(503, { error: 'voice_not_configured' })
  }
  if (!isVoiceId(voiceId)) {
    return json(404, { error: 'unknown_voice' })
  }
  const name =
    rawName
      .replace(/[^\p{L}\p{N} '.-]/gu, '')
      .trim()
      .slice(0, 40) || 'your colleague'
  const key = new Request(`https://voice-preview.invalid/${voiceId}/${encodeURIComponent(name)}`)
  const cache = (caches as unknown as { default: Cache }).default
  const cached = await cache.match(key)
  if (cached) {
    return cached
  }
  const audio = await elevenLabsSpeaker(env.ELEVENLABS_API_KEY, env.VOICE_MODEL || undefined)(
    `Hi, I'm ${name}. I'll take notes in your calls, and when you ask me something by name, I'll answer right there in the meeting.`,
    voiceId,
    {}
  )
  const response = new Response(audio, {
    headers: { 'content-type': 'audio/mpeg', 'cache-control': 'private, max-age=604800' }
  })
  await cache.put(key, response.clone())
  return response
}

/** The per-meeting real-time endpoint: transcript, partial words, who speaks, chat. */
async function recallRealtime(env: Env, request: Request, token: string): Promise<Response> {
  const claims = env.TILE_SECRET ? await readToken<RealtimeClaims>(env.TILE_SECRET, token) : null
  if (!claims || claims.k !== 'rt') {
    return json(403, { error: 'expired' })
  }
  const text = await request.text()
  if (text.length > 1024 * 1024) {
    return json(413, { error: 'request_too_large' })
  }
  const event = JSON.parse(text) as RecallTranscriptEvent
  if (typeof event.event === 'string') {
    await accounts(env, claims.a).realtime(claims.m, event)
  }
  return json(200, { ok: true })
}

/** Mail to nova.sarah@meet.pintella.ai: a calendar invite (or forwarded link) for that colleague. */
async function inbox(message: ForwardableEmailMessage, env: Env): Promise<void> {
  if (message.rawSize > MAX_MAIL_BYTES) {
    message.setReject('Message too large')
    return
  }
  const owner = await directory(env).owner(message.to)
  if (!owner) {
    message.setReject('Unknown address')
    return
  }
  const raw = await new Response(message.raw).arrayBuffer()
  const from =
    /<([^>]+)>/.exec(message.headers.get('from') ?? '')?.[1] ??
    message.headers.get('from') ??
    message.from
  const verified = senderVerified(message.headers, from.trim())
  const config = readServiceConfig(env)
  const { outcome, rsvp } = await accounts(env, owner.account).inviteMail(
    { account: owner.account, config },
    owner.botId,
    raw,
    verified
  )
  console.log('[meetings] invite', outcome.kind, verified ? 'verified' : 'unverified')
  if (rsvp) {
    try {
      await message.reply(new EmailMessage(message.to, message.from, rsvp.raw))
      console.log('[meetings] invite accepted')
    } catch (error) {
      // The calendar just doesn't show it accepted; the colleague still comes.
      console.error('[meetings] accept failed', error instanceof Error ? error.message : error)
    }
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    const config = readServiceConfig(env, request.url)
    try {
      if (url.pathname === '/v1/health') {
        return json(200, {
          ok: true,
          recall: !!env.RECALL_API_KEY && !!env.RECALL_WEBHOOK_SECRET,
          tiles: !!env.TILE_SECRET,
          notes: !!env.ANTHROPIC_API_KEY,
          voice: !!env.ELEVENLABS_API_KEY && !!env.ANTHROPIC_API_KEY
        })
      }
      if (url.pathname === '/v1/meetings' || url.pathname.startsWith('/v1/meetings/')) {
        return await desktopRoute(env, request, url, config)
      }
      if (url.pathname.startsWith('/tile/') && request.method === 'GET') {
        return await tileRoute(env, request, url, config)
      }
      if (url.pathname.startsWith('/stage/') && request.method === 'GET') {
        return await stageRoute(env, request, url, config)
      }
      if (url.pathname === '/v1/browser/live') {
        return await browserLive(env, request, url)
      }
      if (url.pathname === '/connect' && request.method === 'GET') {
        return connectPage(config.publicUrl)
      }
      if (url.pathname === '/v1/recall/status' && request.method === 'POST') {
        return await recallStatus(env, request)
      }
      const realtime = /^\/v1\/recall\/realtime\/([\w-]+\.[\w-]+)$/.exec(url.pathname)
      if (realtime && request.method === 'POST') {
        return await recallRealtime(env, request, realtime[1]!)
      }
      if (url.pathname === '/' && request.method === 'GET') {
        return Response.redirect('https://pintella.ai', 302)
      }
      return notFound()
    } catch (error) {
      if ((error as { status?: number }).status === 413) {
        return json(413, { error: 'request_too_large' })
      }
      if (error instanceof SyntaxError) {
        return json(400, { error: 'invalid_json' })
      }
      console.error(
        '[meetings] request failed',
        url.pathname,
        error instanceof Error ? error.message : error
      )
      return json(500, { error: 'internal' })
    }
  },

  async email(message: ForwardableEmailMessage, env: Env): Promise<void> {
    try {
      await inbox(message, env)
    } catch (error) {
      console.error('[meetings] invite failed', error instanceof Error ? error.message : error)
    }
  }
} satisfies ExportedHandler<Env>

export { AccountObject } from './account-object'
export { DirectoryObject } from './directory-object'
