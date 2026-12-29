import { app, BrowserWindow, nativeImage, type IpcMainInvokeEvent } from 'electron'
import type { Store } from '../../persistence/loading-store/store'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import { OCTOTEK_LOGIN_ACTIVE } from '../../../shared/branding/cloud-sign-in'
import { mainSessionFetch } from '../../network/main-session-fetch'
import { getOrcaCloudAuthConfig } from '../../orca-profiles/cloud-auth/profile-cloud-auth-config'
import { OrcaCloudRequestError } from '../../orca-profiles/cloud-auth/profile-cloud-client'
import { runWithFreshOrcaCloudSession } from '../../orca-profiles/cloud-session/profile-cloud-session-refresh'
import { readSyncActiveProfile } from './sync-active-profile'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import { handleSettingsSet } from '../../ipc/settings/settings-set-handler'
import { onUserSettingsSet } from '../../ipc/settings/user-settings-set-listeners'
import { mainProcessState as state } from '../../startup/main-process-state'
import { SettingsSyncRequestError, settingsSyncEndpoint } from './settings-sync-client'
import { OctotekSettingsSync, type SettingsSyncAccount } from './settings-sync-service'
import { settingsSyncStatePath } from './settings-sync-state'
import { botsRootFolder, localBotHomeFilesystem } from '../../bots/workspaces/bot-home'
import { colleagueHost } from '../colleague-sync/colleague-host'
import { colleagueSyncEndpoint } from '../colleague-sync/colleague-sync-client'
import { OctotekColleagueSync } from '../colleague-sync/colleague-sync-service'
import { colleagueSyncStatePath } from '../colleague-sync/colleague-sync-state'
import { OCTOTEK_SYNCED_SETTING_KEYS } from '../../../shared/octotek/settings-sync-keys'
import { OCTOTEK_PROJECTS_SYNC_KEY } from '../../../shared/octotek/project-sync'
import { createDesktopProjectSync } from '../project-sync/desktop-project-sync'
import { projectSyncStatePath, type OctotekProjectSync } from '../project-sync/project-sync-host'
import {
  OCTOTEK_SYNC_STATUS_CHANGED_CHANNEL,
  type OctotekSyncStatus
} from '../../../shared/octotek/octotek-sync-status'

let service: OctotekSettingsSync | null = null
let colleagues: OctotekColleagueSync | null = null
let projects: OctotekProjectSync | null = null
const FOCUS_SYNC_MIN_GAP_MS = 60_000
const COLLEAGUE_CHANGE_DELAY_MS = 3_000

// Remote values go through the same path as a Settings change, so they are sanitized and their
// side effects (native theme, fonts, terminals) run. No window sent it, so every window refreshes.
const SYNC_EVENT = { sender: { id: -1 } } as unknown as IpcMainInvokeEvent

async function currentAccount(
  endpointFor: (apiBaseUrl: string) => string = settingsSyncEndpoint
): Promise<SettingsSyncAccount | null> {
  // Only OctoTEK's own login service stores settings; never send them to Orca Cloud.
  if (!OCTOTEK_LOGIN_ACTIVE) {
    return null
  }
  const configState = getOrcaCloudAuthConfig()
  if (!configState.configured) {
    return null
  }
  const userDataPath = getProfileUserDataPath()
  const startup = state.activeOrcaProfile
  if (!startup) {
    return null
  }
  const active = await readSyncActiveProfile(startup, userDataPath)
  const cloud = active.profile.cloud
  if (!cloud) {
    return null
  }
  const config = configState.config
  return {
    userId: cloud.userId,
    endpoint: endpointFor(config.apiBaseUrl),
    async withAccessToken(operation) {
      const result = await runWithFreshOrcaCloudSession(config, active, userDataPath, (session) =>
        operation(session.accessToken).catch((error: unknown) => {
          // Lets the session refresh once on an expired token, as other cloud calls do.
          if (error instanceof SettingsSyncRequestError && error.statusCode === 401) {
            throw new OrcaCloudRequestError(401)
          }
          throw error
        })
      )
      return result.status === 'ok' ? { value: result.value } : null
    }
  }
}

/** Dev builds keep their own test data, so they never sync it into a real account unless asked. */
function devBuildSyncAllowed(): boolean {
  return app.isPackaged || process.env.OCTOTEK_DEV_SYNC === '1'
}

export function startOctotekSettingsSync(store: Store): void {
  if (service || !OCTOTEK_LOGIN_ACTIVE || !devBuildSyncAllowed()) {
    return
  }
  const projectSync = createDesktopProjectSync(store, projectSyncStatePath(app.getPath('userData')))
  projects = projectSync
  service = new OctotekSettingsSync({
    statePath: settingsSyncStatePath(app.getPath('userData')),
    fetch: (url, init) => mainSessionFetch(url, init),
    getSettings: () => {
      const settings = store.getSettings() as unknown as Record<string, unknown>
      const list = projectSync.projectsFor(service?.accountUserId())
      return list ? { ...settings, [OCTOTEK_PROJECTS_SYNC_KEY]: list } : settings
    },
    applySettings: async (updates) => {
      const { [OCTOTEK_PROJECTS_SYNC_KEY]: list, ...rest } = updates
      if (list !== undefined) {
        await projectSync.apply(list, service?.accountUserId())
        broadcastStatus()
      }
      if (Object.keys(rest).length > 0) {
        await handleSettingsSet(
          store,
          state.agentAwakeService ?? undefined,
          SYNC_EVENT,
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the merge only applies allowlisted setting keys here; handleSettingsSet sanitizes each value.
          rest as Partial<GlobalSettings>
        )
      }
    },
    onSettingsChanged: (listener) => {
      // Only edits made in Settings count; startup and side-effect writes never reach the account.
      // First-run setup picks on a new computer never beat the account's look.
      const stopSettings = onUserSettingsSet((updates) => {
        if (store.parts.preferences.getOnboarding().closedAt !== null) {
          listener(updates)
        }
      })
      const stopProjects = projectSync.onChange((list) =>
        listener({ [OCTOTEK_PROJECTS_SYNC_KEY]: list })
      )
      return () => {
        stopSettings()
        stopProjects()
      }
    },
    getAccount: currentAccount,
    log: (message, error) => console.warn(`[octotek-settings-sync] ${message}`, error ?? '')
  })
  service.start()
  startColleagueSync()
  // Picks up changes made on another computer when this one comes back to the front.
  let lastFocusSyncAt = 0
  app.on('browser-window-focus', () => {
    const now = Date.now()
    if (now - lastFocusSyncAt >= FOCUS_SYNC_MIN_GAP_MS) {
      lastFocusSyncAt = now
      void projects?.refresh().then(() => service?.sync())
      void colleagues?.sync()
    }
  })
}

// Colleagues (bots) follow the account too: who they are, how they look, SOUL.md and own skills.
function startColleagueSync(): void {
  const settings = service
  if (colleagues || !settings) {
    return
  }
  const sync = new OctotekColleagueSync({
    statePath: colleagueSyncStatePath(app.getPath('userData')),
    fetch: (url, init) => mainSessionFetch(url, init),
    host: colleagueHost({
      bots: () => state.core.runtime?.parts.bots.records ?? null,
      botsRoot: () => botsRootFolder(),
      filesystem: localBotHomeFilesystem,
      shrinkPng: shrinkAvatarPng
    }),
    isEnabled: () => settings.whenLoaded().then(() => settings.isEnabled()),
    getAccount: () => currentAccount(colleagueSyncEndpoint),
    log: (message, error) => console.warn(`[octotek-colleague-sync] ${message}`, error ?? '')
  })
  colleagues = sync
  settings.onStatus(broadcastStatus)
  sync.onStatus(broadcastStatus)
  let changeTimer: ReturnType<typeof setTimeout> | null = null
  let unsubscribe: (() => void) | null = null
  const listen = () => {
    const runtime = state.core.runtime
    if (unsubscribe || !runtime) {
      return
    }
    unsubscribe = runtime.parts.bots.onBotsWritten(() => {
      if (changeTimer) {
        clearTimeout(changeTimer)
      }
      changeTimer = setTimeout(() => {
        changeTimer = null
        void sync.sync()
      }, COLLEAGUE_CHANGE_DELAY_MS)
      changeTimer.unref?.()
    })
  }
  listen()
  void sync.sync().finally(listen)
}

const AVATAR_SYNC_SIZE = 512

/** Uploaded pictures may be up to 2000 px; 512 px keeps each colleague small enough to sync. */
function shrinkAvatarPng(png: Buffer): Buffer {
  const image = nativeImage.createFromBuffer(png)
  const { width, height } = image.getSize()
  if (image.isEmpty() || (width <= AVATAR_SYNC_SIZE && height <= AVATAR_SYNC_SIZE)) {
    return png
  }
  return image
    .resize({ width: AVATAR_SYNC_SIZE, height: AVATAR_SYNC_SIZE, quality: 'best' })
    .toPNG()
}

let running = 0

export function getOctotekSyncStatus(): OctotekSyncStatus {
  const settings = service?.getStatus()
  const people = colleagues?.getStatus()
  return {
    available: service !== null,
    enabled: service?.isEnabled() ?? false,
    running: running > 0,
    settings: {
      outcome: settings?.outcome ?? null,
      lastSyncedAt: settings?.lastSyncedAt ?? null,
      keys: OCTOTEK_SYNCED_SETTING_KEYS.length
    },
    colleagues: {
      outcome: people?.outcome ?? null,
      lastSyncedAt: people?.lastSyncedAt ?? null,
      count: people?.colleagues ?? 0,
      problems: people?.problems ?? [],
      ...(people?.blocked ? { blocked: people.blocked } : {})
    },
    projects: {
      count: projects?.count() ?? 0,
      missing: projects?.missing() ?? []
    }
  }
}

function broadcastStatus(): void {
  const status = getOctotekSyncStatus()
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send(OCTOTEK_SYNC_STATUS_CHANGED_CHANNEL, status)
    }
  }
}

/** Settings' Sync now: both parts, then the fresh status. */
export async function syncOctotekNow(): Promise<OctotekSyncStatus> {
  running += 1
  broadcastStatus()
  try {
    await projects?.refresh()
    await Promise.all([service?.sync(), colleagues?.sync()])
  } finally {
    running -= 1
  }
  broadcastStatus()
  return getOctotekSyncStatus()
}

export async function setOctotekSyncEnabled(enabled: boolean): Promise<OctotekSyncStatus> {
  await service?.whenLoaded()
  service?.setEnabled(enabled)
  if (enabled) {
    return syncOctotekNow()
  }
  broadcastStatus()
  return getOctotekSyncStatus()
}

/** Settings' Dismiss on a project from another computer. */
export async function dismissOctotekProject(key: string): Promise<OctotekSyncStatus> {
  await projects?.dismiss(key)
  broadcastStatus()
  return getOctotekSyncStatus()
}

/** After sign-in, take on the account's look and colleagues right away instead of at the next check. */
export function requestOctotekSettingsSync(): void {
  void service?.sync()
  void colleagues?.sync()
}

export function getOctotekSettingsSync(): OctotekSettingsSync | null {
  return service
}
