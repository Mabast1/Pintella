import { ipcRenderer, type IpcRendererEvent } from 'electron'
import type { OctotekKnowledgeApi } from '../../../shared/octotek/knowledge-bridge'
import type { KbSourceDocument } from '../../../shared/octotek/knowledge-sources'

const call =
  (channel: string) =>
  (...args: unknown[]) =>
    ipcRenderer.invoke(`octotekKnowledge:${channel}`, ...args)

export const octotekKnowledgeBridge: OctotekKnowledgeApi = {
  status: call('status'),
  list: call('list'),
  sharedWithMe: call('sharedWithMe'),
  usage: call('usage'),
  get: call('get'),
  createFolder: call('createFolder'),
  rename: call('rename'),
  previewMove: call('previewMove'),
  move: call('move'),
  trash: call('trash'),
  restore: call('restore'),
  remove: call('remove'),
  access: call('access'),
  share: call('share'),
  unshare: call('unshare'),
  restrict: call('restrict'),
  inherit: call('inherit'),
  people: call('people'),
  search: call('search'),
  chooseFiles: call('chooseFiles'),
  upload: call('upload'),
  download: call('download'),
  preview: call('preview'),
  passage: call('passage'),
  groups: call('groups'),
  openGroupsConsole: call('openGroupsConsole'),
  chooseImportSource: call('chooseImportSource'),
  importSources: call('importSources'),
  importPlan: call('importPlan'),
  importStart: call('importStart'),
  importJobs: call('importJobs'),
  importJobReport: call('importJobReport'),
  importCancel: call('importCancel'),
  importDismiss: call('importDismiss'),
  imports: call('imports'),
  importReport: call('importReport'),
  watchPreview: call('watchPreview'),
  watchAdd: call('watchAdd'),
  watchedFolders: call('watchedFolders'),
  watchPause: call('watchPause'),
  watchCheck: call('watchCheck'),
  watchRemove: call('watchRemove'),
  driveSearch: call('driveSearch'),
  driveFolders: call('driveFolders'),
  onOpenPreview: (callback) => {
    const listener = (_event: IpcRendererEvent, document: KbSourceDocument): void =>
      callback(document)
    ipcRenderer.on('octotekKnowledge:openPreview', listener)
    return () => {
      ipcRenderer.removeListener('octotekKnowledge:openPreview', listener)
    }
  },
  openDriveFile: call('openDriveFile')
}
