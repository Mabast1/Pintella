// Pintella™ meetings: this computer's sign-in, saved state and the client every part shares.
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { app, BrowserWindow } from 'electron'
import type { Bot } from '../../../shared/bot-types'
import { OCTOTEK_LOGIN_ACTIVE } from '../../../shared/branding/cloud-sign-in'
import {
  OCTOTEK_MEETINGS_EVENT_CHANNEL,
  type InvitePolicy,
  type AnswersMode,
  type SpeakingMode,
  type MeetingLiveEvent,
  type MeetingSummary
} from '../../../shared/octotek/meetings'
import { desktopConnectorTokenMint } from '../../connector-cloud/connector-token-mint'
import { mainSessionFetch } from '../../network/main-session-fetch'
import { getOrcaCloudAuthConfig } from '../../orca-profiles/cloud-auth/profile-cloud-auth-config'
import type { OrcaProfileCloudSummary } from '../../../shared/orca-profiles/orca-profiles'
import { readSyncActiveProfile } from '../settings-sync/sync-active-profile'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import { mainProcessState as state } from '../../startup/main-process-state'
import { MeetingsClient, MeetingsRequestError, meetingsServiceUrl } from './meetings-client'

export type CloudColleague = {
  botId: string
  name: string
  role: string
  address: string
  invitePolicy: InvitePolicy
  joinMessage?: string
  voiceId?: string
  speaking?: SpeakingMode
  answers?: AnswersMode
  avatarRev?: number
}

export type SavedState = {
  account: string | null
  /** Per colleague, the profile and picture last sent, by hash. */
  profiles: Record<string, string>
  pictures: Record<string, string>
  /** `meetingId:botId` of notes already filed. */
  filed: string[]
  /** Presenting from this computer's own browser is off (kept across accounts on this computer). */
  demoBrowserOff?: boolean
}

export const MAX_FILED = 500

let client: MeetingsClient | null = null
let cachedToken: { account: string; token: string; expiresAt: number } | null = null
let saved: SavedState | null = null
let accountReady: string | null = null

export function userDataPath(): string {
  return getProfileUserDataPath()
}

function statePath(): string {
  return join(app.getPath('userData'), 'pintella-meetings.json')
}

export async function loadState(): Promise<SavedState> {
  if (saved) {
    return saved
  }
  try {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: our own state file, written only by this module
    const parsed = JSON.parse(await readFile(statePath(), 'utf8')) as Partial<SavedState>
    saved = {
      account: typeof parsed.account === 'string' ? parsed.account : null,
      profiles: parsed.profiles ?? {},
      pictures: parsed.pictures ?? {},
      filed: Array.isArray(parsed.filed) ? parsed.filed.slice(-MAX_FILED) : [],
      ...(parsed.demoBrowserOff === true ? { demoBrowserOff: true } : {})
    }
  } catch {
    saved = { account: null, profiles: {}, pictures: {}, filed: [] }
  }
  return saved
}

export async function saveState(): Promise<void> {
  if (!saved) {
    return
  }
  const path = statePath()
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, JSON.stringify(saved))
}

/** Who is signed in, read without blocking. Only Pintella™'s own sign-in counts. */
async function signedInCloud(): Promise<OrcaProfileCloudSummary | null> {
  const startup = state.activeOrcaProfile
  if (!OCTOTEK_LOGIN_ACTIVE || !getOrcaCloudAuthConfig().configured || !startup) {
    return null
  }
  return (await readSyncActiveProfile(startup, userDataPath())).profile.cloud ?? null
}

/** The signed-in account this computer meets as, or null. */
export async function signedInAccount(): Promise<string | null> {
  return (await signedInCloud())?.userId ?? null
}

export async function freshToken(): Promise<string | null> {
  const account = await signedInAccount()
  const config = getOrcaCloudAuthConfig()
  if (!account || !config.configured) {
    return null
  }
  if (cachedToken?.account === account && cachedToken.expiresAt - 60_000 > Date.now()) {
    return cachedToken.token
  }
  const minted = await desktopConnectorTokenMint(
    config.config,
    userDataPath(),
    account
  )({
    background: false
  })
  if (!minted.ok) {
    return null
  }
  cachedToken = { account, token: minted.value.connectorToken, expiresAt: minted.value.expiresAt }
  return cachedToken.token
}

export function meetings(): MeetingsClient {
  client ??= new MeetingsClient(
    meetingsServiceUrl(),
    (url, init) => mainSessionFetch(url, init),
    freshToken
  )
  return client
}

export function bots(): Bot[] {
  return state.core.runtime?.parts.bots.records.list() ?? []
}

export function localBot(botId: string): Bot | undefined {
  return bots().find((bot) => bot.id === botId)
}

export function hash(value: unknown): string {
  return createHash('sha256')
    .update(
      typeof value === 'string' || value instanceof Uint8Array ? value : JSON.stringify(value)
    )
    .digest('hex')
}

/** Starts a new record when another account signs in on this computer. */
export async function stateFor(account: string): Promise<SavedState> {
  const current = await loadState()
  if (current.account !== account) {
    // Turning off this computer's own demo browser holds for whoever signs in here.
    saved = {
      account,
      profiles: {},
      pictures: {},
      filed: [],
      ...(current.demoBrowserOff ? { demoBrowserOff: true } : {})
    }
    accountReady = null
  }
  return saved!
}

export async function ensureAccount(account: string): Promise<void> {
  if (accountReady === account) {
    return
  }
  const cloud = await signedInCloud()
  const email = cloud?.email?.trim().toLowerCase()
  await meetings().call('PUT', '/v1/meetings/account', {
    ownerName: cloud?.displayName?.trim() || email?.split('@')[0] || '',
    ownerEmails: email ? [email] : [],
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  })
  accountReady = account
}

export async function cloudColleagues(): Promise<CloudColleague[]> {
  const answer = await meetings().call<{ colleagues: CloudColleague[] }>(
    'GET',
    '/v1/meetings/colleagues'
  )
  return answer.colleagues ?? []
}

export async function listMeetings(): Promise<MeetingSummary[]> {
  const answer = await meetings().call<{ meetings: MeetingSummary[] }>('GET', '/v1/meetings')
  return answer.meetings ?? []
}

export function failure(error: unknown): { ok: false; error: string } {
  if (error instanceof MeetingsRequestError) {
    return { ok: false, error: error.code }
  }
  console.warn('[pintella-meetings]', error)
  return { ok: false, error: 'failed' }
}

export function broadcast(event: MeetingLiveEvent): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send(OCTOTEK_MEETINGS_EVENT_CHANNEL, event)
    }
  }
}
