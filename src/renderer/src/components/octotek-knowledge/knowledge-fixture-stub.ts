// Canned answers of the main process for the Knowledge fixtures.
import type { KbItem, KbStatus } from '../../../../shared/octotek/knowledge'
import type { OctotekKnowledgeApi } from '../../../../shared/octotek/knowledge-bridge'
import { saveItemLayout, type ItemLayout } from '../item-grid/use-item-layout'
import { crumbOf } from './knowledge-client'
import {
  ACCESS,
  DEPARTMENTS,
  LIBRARY_ROWS,
  OPERATIONS,
  OPERATIONS_ROWS,
  PEOPLE,
  PERSONAL_STATUS,
  SEARCH_RESULTS,
  SHARED_WITH_ME,
  USAGE
} from './knowledge-fixture-data'
import {
  GROUPS,
  IMPORT_JOB_RUNNING,
  IMPORT_PREVIEW,
  IMPORT_REPORT,
  RECENT_IMPORTS
} from './knowledge-import-fixture-data'
import { saveDriveLiveSearch } from './knowledge-drive-preference'
import { WATCH_PREVIEW, WATCHED_FOLDERS } from './knowledge-watch-fixture-data'

export const ok = <T>(value: T): Promise<{ ok: true; value: T }> =>
  Promise.resolve({ ok: true, value })
export const refuse = (error: string) => (): Promise<{ ok: false; error: string }> =>
  Promise.resolve({ ok: false, error })
export const never = <T>(): Promise<T> => new Promise<T>(() => {})

type Canned = {
  status: KbStatus
  rows?: (parentId: string | null, trashed: boolean) => KbItem[]
  listError?: string
  layout?: ItemLayout
  overrides?: Partial<OctotekKnowledgeApi>
}

export function stub({ status, rows, listError, layout = 'list', overrides }: Canned): () => void {
  return () => {
    // Kept in the browser, so one fixture would change the next.
    saveDriveLiveSearch('usr_1', false)
    saveItemLayout('knowledge', layout)
    const answer = (parentId: string | null, trashed: boolean): KbItem[] =>
      rows ? rows(parentId, trashed) : parentId === null ? DEPARTMENTS : OPERATIONS_ROWS
    const api: OctotekKnowledgeApi = {
      status: async (scope) => (scope === 'private' ? PERSONAL_STATUS : status),
      list: (scope, options) =>
        listError
          ? refuse(listError)()
          : ok(
              scope === 'private' || status.personal
                ? options.parentId === null && !options.trashed
                  ? LIBRARY_ROWS
                  : []
                : answer(options.parentId, options.trashed === true)
            ),
      sharedWithMe: (scope) => ok(scope === 'private' || status.personal ? [] : SHARED_WITH_ME),
      usage: () => ok(USAGE),
      get: (_scope, itemId) => {
        const found = [...DEPARTMENTS, ...OPERATIONS_ROWS].find((row) => row.id === itemId)
        return found ? ok(found) : refuse('item_not_found')()
      },
      createFolder: refuse('forbidden'),
      rename: refuse('forbidden'),
      previewMove: refuse('forbidden'),
      move: refuse('forbidden'),
      trash: refuse('forbidden'),
      restore: refuse('forbidden'),
      remove: refuse('forbidden'),
      access: () => ok(ACCESS),
      share: () => ok(ACCESS),
      unshare: () => ok(ACCESS),
      restrict: () => ok(ACCESS),
      inherit: () => ok(ACCESS),
      people: () => ok(PEOPLE),
      search: () => ok({ results: SEARCH_RESULTS, keywordsOnly: true }),
      chooseFiles: async () => [],
      upload: refuse('forbidden'),
      download: refuse('canceled'),
      preview: refuse('item_not_found'),
      passage: refuse('item_not_found'),
      groups: () => ok(GROUPS),
      openGroupsConsole: async () => true,
      chooseImportSource: async () => null,
      importSources: async () => [],
      importPlan: () => ok(IMPORT_PREVIEW),
      importStart: () => ok(IMPORT_JOB_RUNNING),
      importJobs: async () => [],
      importJobReport: async () => IMPORT_REPORT,
      importCancel: async () => {},
      importDismiss: async () => {},
      imports: () => ok(RECENT_IMPORTS),
      importReport: () => ok(IMPORT_REPORT),
      watchPreview: () => ok(WATCH_PREVIEW),
      watchAdd: () => ok(WATCHED_FOLDERS[0]),
      watchedFolders: async () => [],
      watchPause: async () => {},
      watchCheck: async () => {},
      watchRemove: async () => {},
      driveSearch: () => ok({ state: 'not_connected' }),
      driveFolders: () => ok({ state: 'not_connected' }),
      onOpenPreview: () => () => {},
      openDriveFile: async () => true,
      ...overrides
    }
    Reflect.set(window.api.orcaProfiles, 'octotekKnowledge', api)
    Reflect.set(window.api.orcaProfiles, 'onOctotekWorkspacesStatusChanged', () => () => {})
  }
}

export const SIGNED_IN = {
  orcaProfileAuthStatus: {
    activeProfileId: 'local-default',
    configured: true,
    state: 'connected' as const,
    persistence: 'encrypted' as const,
    cloud: { cloudProfileId: 'usr_1', userId: 'usr_1', email: 'sam@example.com', linkedAt: 1 }
  }
}

export const IN_OPERATIONS_START = { trail: [crumbOf(OPERATIONS)] }
export const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 400))
