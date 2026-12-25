import type {
  ColleagueMeetingsStatus,
  InvitePolicy,
  MeetingDetail,
  MeetingFollowUp,
  MeetingLiveEvent,
  MeetingsActionResult,
  SpeakingMode,
  AnswersMode
} from '../../../shared/octotek/meetings'
import type {
  AppDemoBrowser,
  ConnectedBrowser,
  DemoPlan,
  DemoPlanInput,
  RehearsalTurn,
  StageAction,
  StageView
} from '../../../shared/octotek/meeting-demos'
import type {
  AccountDeletionPreviewResult,
  AccountDeletionStartArgs,
  DesktopAccountDeletionStartResult
} from '../../../shared/orca-profiles/account-deletion'
import type {
  OrcaCloudSignInProgress,
  ConnectCurrentOrcaProfileResult,
  CreateCloudLinkedOrcaProfileArgs,
  CreateCloudLinkedOrcaProfileResult,
  CreateLocalOrcaProfileArgs,
  CreateLocalOrcaProfileResult,
  FindOrcaProfileProjectsByPathArgs,
  FindOrcaProfileProjectsByPathResult,
  OrcaProfileAuthStatus,
  OrcaProfileListResult,
  RefreshCurrentOrcaProfileAuthResult,
  SelectOrcaProfileOrgArgs,
  SelectOrcaProfileOrgResult,
  SignOutCurrentOrcaProfileArgs,
  SignOutCurrentOrcaProfileResult,
  SwitchOrcaProfileArgs,
  SwitchOrcaProfileResult,
  TransferOrcaProfileProjectArgs,
  TransferOrcaProfileProjectResult
} from '../../../shared/orca-profiles/orca-profiles'
import type {
  OrcaCloudConsoleOpenArgs,
  OrcaCloudConsoleOpenResult
} from '../../../shared/orca-cloud-console'

import type { OctotekSyncStatus } from '../../../shared/octotek/octotek-sync-status'
import type { OctotekWorkspacesStatus } from '../../../shared/octotek/workspaces'
import type {
  ArtifactPreviewPicture,
  ArtifactPreviewPictureRequest
} from '../../../shared/artifacts/artifact-preview-picture'
import type { OctotekKnowledgeApi } from '../../../shared/octotek/knowledge-bridge'

export type OrcaProfileApi = {
  /** True when main detected an OS managed policy at birth, before async authStatus resolves. */
  initialManagedDevice?: boolean
  list: () => Promise<OrcaProfileListResult>
  authStatus: () => Promise<OrcaProfileAuthStatus>
  /** Fires when main changed the stored auth status on its own (e.g. a revoked session). */
  onAuthStatusChanged: (callback: () => void) => () => void
  createLocal: (args?: CreateLocalOrcaProfileArgs) => Promise<CreateLocalOrcaProfileResult>
  createCloudLinked: (
    args?: CreateCloudLinkedOrcaProfileArgs
  ) => Promise<CreateCloudLinkedOrcaProfileResult>
  switchProfile: (args: SwitchOrcaProfileArgs) => Promise<SwitchOrcaProfileResult>
  transferProject: (
    args: TransferOrcaProfileProjectArgs
  ) => Promise<TransferOrcaProfileProjectResult>
  findProjectProfiles: (
    args: FindOrcaProfileProjectsByPathArgs
  ) => Promise<FindOrcaProfileProjectsByPathResult>
  connectCurrent: () => Promise<ConnectCurrentOrcaProfileResult>
  signInProgress: () => Promise<OrcaCloudSignInProgress | null>
  onSignInProgressChanged: (
    callback: (progress: OrcaCloudSignInProgress | null) => void
  ) => () => void
  cancelSignIn: () => Promise<void>
  refreshAuth: () => Promise<RefreshCurrentOrcaProfileAuthResult>
  signOutCurrent: (args?: SignOutCurrentOrcaProfileArgs) => Promise<SignOutCurrentOrcaProfileResult>
  selectOrg: (args: SelectOrcaProfileOrgArgs) => Promise<SelectOrcaProfileOrgResult>
  /** Opens a web console page in the system browser, signed in when auth issues a ticket. */
  openCloudConsole: (args: OrcaCloudConsoleOpenArgs) => Promise<OrcaCloudConsoleOpenResult>
  accountDeletionPreview: () => Promise<AccountDeletionPreviewResult>
  accountDeletionStart: (
    args: AccountDeletionStartArgs
  ) => Promise<DesktopAccountDeletionStartResult>
  /** OctoTEK: settings and colleague sync status, plus the Sync now button and on/off switch. */
  octotekSyncStatus: () => Promise<OctotekSyncStatus>
  octotekSyncNow: () => Promise<OctotekSyncStatus>
  octotekSyncSetEnabled: (enabled: boolean) => Promise<OctotekSyncStatus>
  octotekSyncDismissProject: (key: string) => Promise<OctotekSyncStatus>
  onOctotekSyncStatusChanged: (callback: (status: OctotekSyncStatus) => void) => () => void
  /** OctoTEK: the workspace (Personal or a company) this person works in on this computer. */
  octotekWorkspacesStatus: () => Promise<OctotekWorkspacesStatus>
  octotekWorkspacesRefresh: () => Promise<OctotekWorkspacesStatus>
  octotekWorkspacesSelect: (workspaceId: string) => Promise<OctotekWorkspacesStatus>
  octotekWorkspacesOpenConsole: (workspaceId: string) => Promise<boolean>
  onOctotekWorkspacesStatusChanged: (
    callback: (status: OctotekWorkspacesStatus) => void
  ) => () => void
  /** OctoTEK: the Knowledge page (the organization's files and the person's own library). */
  octotekKnowledge: OctotekKnowledgeApi
  /** Pintella: one artifact's still picture for the Artifacts grid. */
  artifactPreviewPicture: (
    request: ArtifactPreviewPictureRequest
  ) => Promise<ArtifactPreviewPicture>
  /** The card left the view: its page is not opened if it is still waiting its turn. */
  cancelArtifactPreviewPicture: (request: ArtifactPreviewPictureRequest) => Promise<void>
  /** Pintella: a colleague's Meetings tab. */
  meetingsStatus: (botId: string) => Promise<ColleagueMeetingsStatus>
  meetingDetail: (meetingId: string) => Promise<MeetingsActionResult<MeetingDetail>>
  joinMeeting: (input: {
    botIds: string[]
    url: string
    title?: string
  }) => Promise<MeetingsActionResult>
  leaveMeeting: (meetingId: string, botId?: string) => Promise<MeetingsActionResult>
  claimMeetingOwner: (
    meetingId: string,
    speaker: string,
    mine: boolean
  ) => Promise<MeetingsActionResult>
  approveMeeting: (meetingId: string) => Promise<MeetingsActionResult>
  declineMeeting: (meetingId: string) => Promise<MeetingsActionResult>
  removeMeeting: (meetingId: string) => Promise<MeetingsActionResult<true>>
  saveColleagueMeetings: (
    botId: string,
    settings: {
      invitePolicy?: InvitePolicy
      joinMessage?: string
      voiceId?: string | null
      speaking?: SpeakingMode
      answers?: AnswersMode
    }
  ) => Promise<ColleagueMeetingsStatus>
  previewMeetingVoice: (voiceId: string, name: string) => Promise<MeetingsActionResult<string>>
  /** The colleague's character without its background, for its call tile; true when it was new. */
  setMeetingCharacter: (
    botId: string,
    look: string,
    png: string,
    still?: string
  ) => Promise<boolean>
  meetingFollowUp: (
    meetingId: string,
    fresh: boolean,
    when: string
  ) => Promise<MeetingsActionResult<MeetingFollowUp>>
  removeAllMeetings: () => Promise<MeetingsActionResult<number>>
  openMeetingMail: (draft: { to: string[]; subject: string; body: string }) => Promise<boolean>
  watchMeetings: (on: boolean) => Promise<void>
  onMeetingEvent: (callback: (event: MeetingLiveEvent) => void) => () => void
  /** Pintella: browsers connected for demos, demo plans and the Stage a colleague shares. */
  meetingBrowsers: () => Promise<MeetingsActionResult<ConnectedBrowser[]>>
  connectMeetingBrowser: () => Promise<MeetingsActionResult<true>>
  removeMeetingBrowser: (device: string) => Promise<MeetingsActionResult<true>>
  preferMeetingBrowser: (device: string | null) => Promise<MeetingsActionResult<true>>
  appMeetingBrowser: (on?: boolean) => Promise<MeetingsActionResult<AppDemoBrowser>>
  demoPlans: (botId: string) => Promise<MeetingsActionResult<DemoPlan[]>>
  saveDemoPlan: (
    botId: string,
    planId: string,
    input: DemoPlanInput
  ) => Promise<MeetingsActionResult<DemoPlan>>
  removeDemoPlan: (botId: string, planId: string) => Promise<MeetingsActionResult<true>>
  meetingStage: (meetingId: string, botId: string) => Promise<MeetingsActionResult<StageView>>
  meetingStageControl: (
    meetingId: string,
    botId: string,
    action: StageAction
  ) => Promise<MeetingsActionResult<StageView>>
  startDemo: (
    meetingId: string,
    botId: string,
    planId: string
  ) => Promise<MeetingsActionResult<StageView>>
  rehearseDemo: (
    meetingId: string,
    botId: string,
    question: string,
    fresh: boolean
  ) => Promise<MeetingsActionResult<{ text: string; turns: RehearsalTurn[] }>>
  openStagePreview: (url: string) => Promise<boolean>
}
