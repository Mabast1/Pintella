import type { OctotekKnowledgeApi } from '../../../../../shared/octotek/knowledge-bridge'

const NOT_AVAILABLE = { ok: false as const, error: 'not_available' }
const refuse = async (): Promise<typeof NOT_AVAILABLE> => NOT_AVAILABLE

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
  download: refuse
}
