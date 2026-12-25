import type { PreloadApi } from '../../../../../preload/api-types'
import {
  DEFAULT_LOCAL_ORCA_PROFILE_ID,
  createDefaultLocalOrcaProfile
} from '../../../../../shared/orca-profiles/orca-profiles'
import { noopUnsubscribe } from '../web-storage'
import type { OctotekSyncStatus } from '../../../../../shared/octotek/octotek-sync-status'
import type { OctotekWorkspacesStatus } from '../../../../../shared/octotek/workspaces'
import { webOctotekKnowledgeApi } from './web-octotek-knowledge-api'

const MEETINGS_OFF = 'unsupported'

export function createWebOrcaProfilesApi(): Partial<PreloadApi> {
  const webOrcaProfileAuthStatus = () =>
    Promise.resolve({
      activeProfileId: DEFAULT_LOCAL_ORCA_PROFILE_ID,
      configured: false,
      state: 'unconfigured' as const,
      persistence: 'none' as const,
      setupMessage: 'Orca Cloud sign-in is not available in the browser fallback.'
    })
  return {
    orcaProfiles: {
      list: () =>
        Promise.resolve({
          activeProfileId: DEFAULT_LOCAL_ORCA_PROFILE_ID,
          profiles: [createDefaultLocalOrcaProfile(0)],
          multiProfileUi: false
        }),
      authStatus: webOrcaProfileAuthStatus,
      onAuthStatusChanged: () => noopUnsubscribe,
      onSignInProgressChanged: () => noopUnsubscribe,
      createLocal: () =>
        Promise.resolve({
          activeProfileId: DEFAULT_LOCAL_ORCA_PROFILE_ID,
          profiles: [createDefaultLocalOrcaProfile(0)],
          profile: createDefaultLocalOrcaProfile(0)
        }),
      createCloudLinked: async () => ({
        status: 'unconfigured',
        auth: await webOrcaProfileAuthStatus()
      }),
      switchProfile: () => Promise.resolve({ status: 'already-active' }),
      transferProject: (args) =>
        Promise.resolve({
          status: 'duplicate-target',
          sourceProfileId: args.sourceProfileId,
          targetProfileId: args.targetProfileId,
          sourceRepoId: args.repoId,
          duplicateRepoId: args.repoId
        }),
      findProjectProfiles: async () => ({ projects: [] }),
      connectCurrent: async () => ({
        status: 'unconfigured',
        auth: await webOrcaProfileAuthStatus()
      }),
      signInProgress: async () => null,
      cancelSignIn: async () => {},
      refreshAuth: async () => ({
        status: 'unconfigured',
        auth: await webOrcaProfileAuthStatus()
      }),
      signOutCurrent: async () => ({
        status: 'signed-out',
        auth: await webOrcaProfileAuthStatus(),
        activeProfileId: DEFAULT_LOCAL_ORCA_PROFILE_ID,
        profiles: [createDefaultLocalOrcaProfile(0)]
      }),
      selectOrg: async () => ({
        status: 'unconfigured',
        auth: await webOrcaProfileAuthStatus()
      }),
      openCloudConsole: async () => ({ status: 'unconfigured' }),
      accountDeletionPreview: async () => ({ status: 'unconfigured' }),
      accountDeletionStart: async () => ({
        status: 'failed',
        error: '',
        errorCode: 'unconfigured'
      }),
      octotekSyncStatus: async () => webOctotekSyncStatus,
      octotekSyncNow: async () => webOctotekSyncStatus,
      octotekSyncSetEnabled: async () => webOctotekSyncStatus,
      octotekSyncDismissProject: async () => webOctotekSyncStatus,
      onOctotekSyncStatusChanged: () => noopUnsubscribe,
      octotekWorkspacesStatus: async () => webOctotekWorkspacesStatus,
      octotekWorkspacesRefresh: async () => webOctotekWorkspacesStatus,
      octotekWorkspacesSelect: async () => webOctotekWorkspacesStatus,
      octotekWorkspacesOpenConsole: async () => false,
      onOctotekWorkspacesStatusChanged: () => noopUnsubscribe,
      octotekKnowledge: webOctotekKnowledgeApi,
      // The browser fallback has no hidden window to draw a page in; cards show the drawn document.
      artifactPreviewPicture: async () => null,
      cancelArtifactPreviewPicture: async () => {},
      // Meetings run in the desktop app only.
      meetingsStatus: async () => ({ available: false, reason: MEETINGS_OFF }),
      meetingDetail: async () => ({ ok: false, error: MEETINGS_OFF }),
      joinMeeting: async () => ({ ok: false, error: MEETINGS_OFF }),
      leaveMeeting: async () => ({ ok: false, error: MEETINGS_OFF }),
      claimMeetingOwner: async () => ({ ok: false, error: MEETINGS_OFF }),
      approveMeeting: async () => ({ ok: false, error: MEETINGS_OFF }),
      declineMeeting: async () => ({ ok: false, error: MEETINGS_OFF }),
      removeMeeting: async () => ({ ok: false, error: MEETINGS_OFF }),
      saveColleagueMeetings: async () => ({ available: false, reason: MEETINGS_OFF }),
      previewMeetingVoice: async () => ({ ok: false, error: MEETINGS_OFF }),
      setMeetingCharacter: async () => false,
      meetingFollowUp: async () => ({ ok: false, error: MEETINGS_OFF }),
      removeAllMeetings: async () => ({ ok: false, error: MEETINGS_OFF }),
      openMeetingMail: async () => false,
      watchMeetings: async () => undefined,
      onMeetingEvent: () => noopUnsubscribe,
      meetingBrowsers: async () => ({ ok: false, error: MEETINGS_OFF }),
      connectMeetingBrowser: async () => ({ ok: false, error: MEETINGS_OFF }),
      removeMeetingBrowser: async () => ({ ok: false, error: MEETINGS_OFF }),
      preferMeetingBrowser: async () => ({ ok: false, error: MEETINGS_OFF }),
      appMeetingBrowser: async () => ({ ok: false, error: MEETINGS_OFF }),
      demoPlans: async () => ({ ok: false, error: MEETINGS_OFF }),
      saveDemoPlan: async () => ({ ok: false, error: MEETINGS_OFF }),
      removeDemoPlan: async () => ({ ok: false, error: MEETINGS_OFF }),
      meetingStage: async () => ({ ok: false, error: MEETINGS_OFF }),
      meetingStageControl: async () => ({ ok: false, error: MEETINGS_OFF }),
      startDemo: async () => ({ ok: false, error: MEETINGS_OFF }),
      rehearseDemo: async () => ({ ok: false, error: MEETINGS_OFF }),
      openStagePreview: async () => false
    }
  }
}

// Sync runs in the desktop app only; the browser fallback hides the section.
const webOctotekSyncStatus: OctotekSyncStatus = {
  available: false,
  enabled: false,
  running: false,
  settings: { outcome: null, lastSyncedAt: null, keys: 0 },
  colleagues: { outcome: null, lastSyncedAt: null, count: 0, problems: [] },
  projects: { count: 0, missing: [] }
}

// Workspaces are chosen in the desktop app only; the browser fallback hides the switcher.
const webOctotekWorkspacesStatus: OctotekWorkspacesStatus = {
  available: false,
  signedIn: false,
  loading: false,
  outcome: null,
  workspaces: [],
  activeWorkspaceId: null,
  activeWorkspace: null,
  lastLoadedAt: null
}
