// OctoTEK: IPC for the Knowledge page. Every argument is checked here.
import { stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { app, BrowserWindow, dialog, type IpcMainInvokeEvent } from 'electron'
import { translateMain } from '../../i18n/main-i18n'
import { KB_FILE_EXTENSIONS, type KbResult, type KbStatus } from '../../../shared/octotek/knowledge'
import { KB_SEARCH_LIMIT, type KbLocalFile } from '../../../shared/octotek/knowledge-bridge'
import * as knowledge from '../../octotek/knowledge/desktop-knowledge'
import type { KnowledgeApi } from '../../octotek/knowledge/knowledge-client'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import { registerOctotekKnowledgeImportHandlers } from './knowledge-import-handlers'
import { registerOctotekKnowledgeWatchHandlers } from './knowledge-watch-handlers'
import {
  chunkIndexArg,
  filePathArg,
  grantTargetArg,
  idArg,
  levelArg,
  listOptionsArg,
  nameArg,
  orgArg,
  parentArg,
  queryArg,
  scopeArg,
  uploadTargetArg
} from './knowledge-handler-args'

const INVALID: KbResult<never> = { ok: false, error: 'invalid_request' }
const MAX_PICKED_FILES = 200

const NOT_AVAILABLE: KbStatus = {
  available: false,
  signedIn: false,
  orgId: null,
  orgName: null,
  personal: true,
  role: null,
  maxFileBytes: null
}

const windowOf = (event: IpcMainInvokeEvent): BrowserWindow | null =>
  BrowserWindow.fromWebContents(event.sender)

async function chooseFiles(event: IpcMainInvokeEvent, single: boolean): Promise<KbLocalFile[]> {
  const options: Electron.OpenDialogOptions = {
    title: translateMain('native.dialog.knowledgeUpload', 'Upload to Knowledge'),
    filters: [
      {
        name: translateMain('native.dialog.knowledgeDocuments', 'Documents'),
        extensions: [...KB_FILE_EXTENSIONS]
      }
    ],
    properties: single ? ['openFile'] : ['openFile', 'multiSelections']
  }
  const parent = windowOf(event)
  const picked = parent
    ? await dialog.showOpenDialog(parent, options)
    : await dialog.showOpenDialog(options)
  if (picked.canceled) {
    return []
  }
  const files: KbLocalFile[] = []
  for (const path of picked.filePaths.slice(0, MAX_PICKED_FILES)) {
    const info = await stat(path).catch(() => null)
    if (info?.isFile()) {
      files.push({ path, name: basename(path), bytes: info.size })
    }
  }
  return files
}

async function download(
  event: IpcMainInvokeEvent,
  scope: knowledge.KnowledgeScope,
  itemId: string,
  name: string,
  orgId: string | undefined
): Promise<KbResult<{ path: string }>> {
  const options: Electron.SaveDialogOptions = {
    defaultPath: join(app.getPath('downloads'), name)
  }
  const parent = windowOf(event)
  const chosen = parent
    ? await dialog.showSaveDialog(parent, options)
    : await dialog.showSaveDialog(options)
  if (chosen.canceled || !chosen.filePath) {
    return { ok: false, error: 'canceled' }
  }
  const saved = await knowledge.saveKnowledgeFile(scope, itemId, chosen.filePath, orgId)
  return saved.ok ? { ok: true, value: { path: saved.value.path } } : saved
}

export function registerOctotekKnowledgeHandlers(ipc: IpcHandleRegistrar): void {
  registerOctotekKnowledgeImportHandlers(ipc)
  registerOctotekKnowledgeWatchHandlers(ipc)
  /** One call on an item: the scope and the item id are checked, then `run` gets the service. */
  const onItem = <T>(
    channel: string,
    run: (api: KnowledgeApi, itemId: string, rest: unknown[]) => Promise<KbResult<T>> | null
  ): void =>
    ipc.handle(channel, (_event, scopeValue: unknown, idValue: unknown, ...rest: unknown[]) => {
      const scope = scopeArg(scopeValue)
      const itemId = idArg(idValue)
      if (!scope || !itemId) {
        return INVALID
      }
      return knowledge.withKnowledge<T>(
        scope,
        async (api) => (await run(api, itemId, rest)) ?? INVALID
      )
    })

  ipc.handle('octotekKnowledge:status', (_event, value: unknown) => {
    const scope = scopeArg(value)
    return scope ? knowledge.getKnowledgeStatus(scope) : NOT_AVAILABLE
  })
  ipc.handle('octotekKnowledge:list', (_event, scopeValue: unknown, value: unknown) => {
    const scope = scopeArg(scopeValue)
    const options = listOptionsArg(value)
    return scope && options ? knowledge.withKnowledge(scope, (api) => api.list(options)) : INVALID
  })
  ipc.handle('octotekKnowledge:sharedWithMe', (_event, value: unknown) => {
    const scope = scopeArg(value)
    return scope ? knowledge.withKnowledge(scope, (api) => api.sharedWithMe()) : INVALID
  })
  ipc.handle('octotekKnowledge:usage', (_event, value: unknown) => {
    const scope = scopeArg(value)
    return scope ? knowledge.withKnowledge(scope, (api) => api.usage()) : INVALID
  })
  ipc.handle(
    'octotekKnowledge:createFolder',
    (_event, scopeValue: unknown, parentValue: unknown, nameValue: unknown) => {
      const scope = scopeArg(scopeValue)
      const parent = parentArg(parentValue)
      const name = nameArg(nameValue)
      return scope && parent && name
        ? knowledge.withKnowledge(scope, (api) => api.createFolder(parent.parentId, name))
        : INVALID
    }
  )
  onItem('octotekKnowledge:get', (api, itemId) => api.get(itemId))
  onItem('octotekKnowledge:rename', (api, itemId, [value]) => {
    const name = nameArg(value)
    return name ? api.rename(itemId, name) : null
  })
  onItem('octotekKnowledge:previewMove', (api, itemId, [value]) => {
    const parentId = idArg(value)
    return parentId ? api.previewMove(itemId, parentId) : null
  })
  onItem('octotekKnowledge:move', (api, itemId, [value]) => {
    const parentId = idArg(value)
    return parentId ? api.move(itemId, parentId) : null
  })
  onItem('octotekKnowledge:trash', (api, itemId) => api.trash(itemId))
  onItem('octotekKnowledge:restore', (api, itemId) => api.restore(itemId))
  onItem<true>('octotekKnowledge:remove', async (api, itemId) => {
    const removed = await api.remove(itemId)
    return removed.ok ? { ok: true, value: true } : removed
  })
  onItem('octotekKnowledge:access', (api, itemId) => api.access(itemId))
  onItem('octotekKnowledge:share', (api, itemId, [targetValue, levelValue]) => {
    const target = grantTargetArg(targetValue)
    const level = levelArg(levelValue)
    return target && level ? api.share(itemId, target, level) : null
  })
  onItem('octotekKnowledge:unshare', (api, itemId, [value]) => {
    const target = grantTargetArg(value)
    return target ? api.unshare(itemId, target) : null
  })
  onItem('octotekKnowledge:restrict', (api, itemId) => api.restrict(itemId))
  onItem('octotekKnowledge:inherit', (api, itemId) => api.inherit(itemId))
  ipc.handle('octotekKnowledge:people', () => knowledge.listKnowledgePeople())
  ipc.handle('octotekKnowledge:search', (_event, scopeValue: unknown, value: unknown) => {
    const scope = scopeArg(scopeValue)
    const query = queryArg(value)
    return scope && query
      ? knowledge.withKnowledge(scope, (api) => api.search(query, KB_SEARCH_LIMIT, 'app'))
      : INVALID
  })
  ipc.handle('octotekKnowledge:chooseFiles', (event, single: unknown) =>
    chooseFiles(event, single === true)
  )
  ipc.handle(
    'octotekKnowledge:upload',
    (_event, scopeValue: unknown, targetValue: unknown, pathValue: unknown) => {
      const scope = scopeArg(scopeValue)
      const target = uploadTargetArg(targetValue)
      const filePath = filePathArg(pathValue)
      return scope && target && filePath
        ? knowledge.uploadKnowledgeFile(scope, target, filePath)
        : INVALID
    }
  )
  ipc.handle(
    'octotekKnowledge:download',
    (event, scopeValue: unknown, idValue: unknown, nameValue: unknown, orgValue: unknown) => {
      const scope = scopeArg(scopeValue)
      const itemId = idArg(idValue)
      const name = nameArg(nameValue)
      const org = orgArg(orgValue)
      return scope && itemId && name && org
        ? download(event, scope, itemId, name, org.orgId)
        : INVALID
    }
  )
  ipc.handle(
    'octotekKnowledge:preview',
    (_event, scopeValue: unknown, idValue: unknown, orgValue: unknown) => {
      const scope = scopeArg(scopeValue)
      const itemId = idArg(idValue)
      const org = orgArg(orgValue)
      return scope && itemId && org
        ? knowledge.previewKnowledgeFile(scope, itemId, org.orgId)
        : INVALID
    }
  )
  ipc.handle(
    'octotekKnowledge:passage',
    (_event, scopeValue: unknown, idValue: unknown, orgValue: unknown, chunkValue: unknown) => {
      const scope = scopeArg(scopeValue)
      const itemId = idArg(idValue)
      const org = orgArg(orgValue)
      const chunkIndex = chunkIndexArg(chunkValue)
      return scope && itemId && org && chunkIndex !== null
        ? knowledge.readKnowledgePassage(scope, itemId, chunkIndex, org.orgId)
        : INVALID
    }
  )
}
