import { ipcRenderer } from 'electron'
import { subscribeToIpc } from '../subscribe-to-ipc'
import type { PreloadApi } from '../../api-types'
import {
  ORCA_PROFILE_AUTH_STATUS_CHANGED_CHANNEL,
  ORCA_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL
} from '../../../shared/orca-profiles/orca-profile-channels'
import type {
  OrcaCloudSignInProgress,
  OrcaProfileListResult,
  SwitchOrcaProfileResult,
  TransferOrcaProfileProjectResult
} from '../../../shared/orca-profiles/orca-profiles'
import {
  OCTOTEK_SYNC_STATUS_CHANGED_CHANNEL,
  type OctotekSyncStatus
} from '../../../shared/octotek/octotek-sync-status'
import { octotekWorkspacesBridge } from './octotek-workspaces-bridge'
import { octotekKnowledgeBridge } from './octotek-knowledge-bridge'
import {
  OCTOTEK_MEETINGS_EVENT_CHANNEL,
  type MeetingLiveEvent
} from '../../../shared/octotek/meetings'
import { prepareAndInvokeAppRestart } from '../../renderer/restart/renderer-restart-wiring'
import { awaitBeforeUnloadCheckpoint } from '../../renderer/renderer-runtime'

export const orcaProfilesApi = {
  initialManagedDevice: process.argv.includes('--orca-managed-device'),
  list: () => ipcRenderer.invoke('orcaProfiles:list'),
  authStatus: () => ipcRenderer.invoke('orcaProfiles:authStatus'),
  onAuthStatusChanged: (callback: () => void): (() => void) => {
    const listener = (): void => callback()
    return subscribeToIpc(ORCA_PROFILE_AUTH_STATUS_CHANGED_CHANNEL, listener)
  },
  onSignInProgressChanged: (
    callback: (progress: OrcaCloudSignInProgress | null) => void
  ): (() => void) => {
    const listener = (_event: unknown, progress: OrcaCloudSignInProgress | null): void =>
      callback(progress)
    return subscribeToIpc(ORCA_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL, listener)
  },
  createLocal: (args) => ipcRenderer.invoke('orcaProfiles:createLocal', args),
  createCloudLinked: (args) => ipcRenderer.invoke('orcaProfiles:createCloudLinked', args),
  switchProfile: (args) =>
    prepareAndInvokeAppRestart(
      window,
      (): Promise<SwitchOrcaProfileResult> => ipcRenderer.invoke('orcaProfiles:switch', args),
      awaitBeforeUnloadCheckpoint,
      (result) => result.status !== 'already-active'
    ),
  transferProject: async (args) => {
    const invoke = (): Promise<TransferOrcaProfileProjectResult> =>
      ipcRenderer.invoke('orcaProfiles:transferProject', args)
    if (args.mode !== 'move') {
      return invoke()
    }
    const current: OrcaProfileListResult = await ipcRenderer.invoke('orcaProfiles:list')
    if (args.sourceProfileId !== current.activeProfileId) {
      return invoke()
    }
    return prepareAndInvokeAppRestart(
      window,
      invoke,
      awaitBeforeUnloadCheckpoint,
      (result) => result.status === 'transferred' && result.appExit !== undefined
    )
  },
  findProjectProfiles: (args) => ipcRenderer.invoke('orcaProfiles:findProjectProfiles', args),
  connectCurrent: () => ipcRenderer.invoke('orcaProfiles:connectCurrent'),
  signInProgress: () => ipcRenderer.invoke('orcaProfiles:signInProgress'),
  cancelSignIn: () => ipcRenderer.invoke('orcaProfiles:cancelSignIn'),
  refreshAuth: () => ipcRenderer.invoke('orcaProfiles:refreshAuth'),
  signOutCurrent: (args) => ipcRenderer.invoke('orcaProfiles:signOutCurrent', args),
  selectOrg: (args) => ipcRenderer.invoke('orcaProfiles:selectOrg', args),
  openCloudConsole: (args) => ipcRenderer.invoke('orcaProfiles:openCloudConsole', args),
  accountDeletionPreview: () => ipcRenderer.invoke('orcaProfiles:accountDeletionPreview'),
  accountDeletionStart: (args) => ipcRenderer.invoke('orcaProfiles:accountDeletionStart', args),
  octotekSyncStatus: () => ipcRenderer.invoke('octotekSync:status'),
  octotekSyncNow: () => ipcRenderer.invoke('octotekSync:syncNow'),
  octotekSyncSetEnabled: (enabled) => ipcRenderer.invoke('octotekSync:setEnabled', enabled),
  octotekSyncDismissProject: (key) => ipcRenderer.invoke('octotekSync:dismissProject', key),
  onOctotekSyncStatusChanged: (callback: (status: OctotekSyncStatus) => void): (() => void) => {
    const listener = (_event: unknown, status: OctotekSyncStatus): void => callback(status)
    ipcRenderer.on(OCTOTEK_SYNC_STATUS_CHANGED_CHANNEL, listener)
    return () => ipcRenderer.removeListener(OCTOTEK_SYNC_STATUS_CHANGED_CHANNEL, listener)
  },
  ...octotekWorkspacesBridge,
  octotekKnowledge: octotekKnowledgeBridge,
  artifactPreviewPicture: (request) => ipcRenderer.invoke('artifacts:previewPicture', request),
  cancelArtifactPreviewPicture: (request) =>
    ipcRenderer.invoke('artifacts:cancelPreviewPicture', request),
  meetingsStatus: (botId) => ipcRenderer.invoke('octotekMeetings:status', botId),
  meetingDetail: (meetingId) => ipcRenderer.invoke('octotekMeetings:detail', meetingId),
  joinMeeting: (input) => ipcRenderer.invoke('octotekMeetings:join', input),
  leaveMeeting: (meetingId, botId) => ipcRenderer.invoke('octotekMeetings:leave', meetingId, botId),
  claimMeetingOwner: (meetingId, speaker, mine) =>
    ipcRenderer.invoke('octotekMeetings:claimOwner', meetingId, speaker, mine),
  approveMeeting: (meetingId) => ipcRenderer.invoke('octotekMeetings:approve', meetingId),
  declineMeeting: (meetingId) => ipcRenderer.invoke('octotekMeetings:decline', meetingId),
  removeMeeting: (meetingId) => ipcRenderer.invoke('octotekMeetings:remove', meetingId),
  meetingFollowUp: (meetingId, fresh, when) =>
    ipcRenderer.invoke('octotekMeetings:followUp', meetingId, fresh, when),
  removeAllMeetings: () => ipcRenderer.invoke('octotekMeetings:removeAll'),
  openMeetingMail: (draft) => ipcRenderer.invoke('octotekMeetings:openMail', draft),
  saveColleagueMeetings: (botId, settings) =>
    ipcRenderer.invoke('octotekMeetings:saveColleague', botId, settings),
  previewMeetingVoice: (voiceId, name) =>
    ipcRenderer.invoke('octotekMeetings:previewVoice', voiceId, name),
  setMeetingCharacter: (botId, look, png, still) =>
    ipcRenderer.invoke('octotekMeetings:setCharacter', botId, look, png, still),
  watchMeetings: (on) => ipcRenderer.invoke('octotekMeetings:watch', on),
  onMeetingEvent: (callback: (event: MeetingLiveEvent) => void): (() => void) => {
    const listener = (_event: unknown, event: MeetingLiveEvent): void => callback(event)
    ipcRenderer.on(OCTOTEK_MEETINGS_EVENT_CHANNEL, listener)
    return () => ipcRenderer.removeListener(OCTOTEK_MEETINGS_EVENT_CHANNEL, listener)
  },
  meetingBrowsers: () => ipcRenderer.invoke('octotekMeetings:browsers'),
  connectMeetingBrowser: () => ipcRenderer.invoke('octotekMeetings:connectBrowser'),
  removeMeetingBrowser: (device) => ipcRenderer.invoke('octotekMeetings:removeBrowser', device),
  preferMeetingBrowser: (device) => ipcRenderer.invoke('octotekMeetings:preferBrowser', device),
  appMeetingBrowser: (on) => ipcRenderer.invoke('octotekMeetings:appBrowser', on),
  demoPlans: (botId) => ipcRenderer.invoke('octotekMeetings:demoPlans', botId),
  saveDemoPlan: (botId, planId, input) =>
    ipcRenderer.invoke('octotekMeetings:saveDemoPlan', botId, planId, input),
  removeDemoPlan: (botId, planId) =>
    ipcRenderer.invoke('octotekMeetings:removeDemoPlan', botId, planId),
  meetingStage: (meetingId, botId) => ipcRenderer.invoke('octotekMeetings:stage', meetingId, botId),
  meetingStageControl: (meetingId, botId, action) =>
    ipcRenderer.invoke('octotekMeetings:stageControl', meetingId, botId, action),
  startDemo: (meetingId, botId, planId) =>
    ipcRenderer.invoke('octotekMeetings:startDemo', meetingId, botId, planId),
  rehearseDemo: (meetingId, botId, question, fresh) =>
    ipcRenderer.invoke('octotekMeetings:rehearse', meetingId, botId, question, fresh),
  openStagePreview: (url) => ipcRenderer.invoke('octotekMeetings:openStagePreview', url)
} satisfies PreloadApi['orcaProfiles']
