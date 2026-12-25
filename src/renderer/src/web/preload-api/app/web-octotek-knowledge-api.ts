import { kbNotAvailable, type KbFailure } from '../../../../../shared/octotek/knowledge'
import type { OctotekKnowledgeApi } from '../../../../../shared/octotek/knowledge-bridge'

const refuse = async (): Promise<KbFailure> => kbNotAvailable()

// Knowledge runs in the desktop app only; the page shows "not available" in the browser fallback.
export const webOctotekKnowledgeApi: OctotekKnowledgeApi = {
  status: async () => ({
    available: false,
    signedIn: false,
    orgId: null,
    orgName: null,
    personal: true,
    role: null,
    maxFileBytes: null
  }),
  list: refuse,
  sharedWithMe: refuse,
  usage: refuse,
  get: refuse,
  createFolder: refuse,
  rename: refuse,
  previewMove: refuse,
  move: refuse,
  trash: refuse,
  restore: refuse,
  remove: refuse,
  access: refuse,
  share: refuse,
  unshare: refuse,
  restrict: refuse,
  inherit: refuse,
  people: refuse,
  search: refuse,
  chooseFiles: async () => [],
  upload: refuse,
  download: refuse,
  groups: refuse,
  openGroupsConsole: async () => false,
  chooseImportSource: async () => null,
  importSources: async () => [],
  importPlan: refuse,
  importStart: refuse,
  importJobs: async () => [],
  importJobReport: async () => [],
  importCancel: async () => {},
  importDismiss: async () => {},
  imports: refuse,
  importReport: refuse,
  watchPreview: refuse,
  watchAdd: refuse,
  watchedFolders: async () => [],
  watchPause: async () => {},
  watchCheck: async () => {},
  watchRemove: async () => {},
  driveSearch: refuse,
  driveFolders: refuse,
  openDriveFile: async () => false
}
