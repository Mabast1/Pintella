// OctoTEK: IPC for groups and bulk imports on the Knowledge page. Every argument is checked here.
import { BrowserWindow, dialog, type IpcMainInvokeEvent } from 'electron'
import { translateMain } from '../../i18n/main-i18n'
import type { KbResult } from '../../../shared/octotek/knowledge'
import type { KbImportSource, KbImportSourceKind } from '../../../shared/octotek/knowledge-imports'
import * as imports from '../../octotek/knowledge/desktop-knowledge-imports'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import { filePathArg, idArg, idListArg, importKindArg, scopeArg } from './knowledge-handler-args'

const INVALID: KbResult<never> = { ok: false, error: 'invalid_request' }
const MAX_DROPPED_PATHS = 50
const MAX_IMPORT_PARTS = 20

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

async function chooseSource(
  event: IpcMainInvokeEvent,
  kind: KbImportSourceKind
): Promise<KbImportSource | null> {
  const options: Electron.OpenDialogOptions =
    kind === 'folder'
      ? {
          title: translateMain('native.dialog.knowledgeImportFolder', 'Import a folder'),
          properties: ['openDirectory']
        }
      : {
          title: translateMain('native.dialog.knowledgeImportZip', 'Import a ZIP file'),
          filters: [
            {
              name: translateMain('native.dialog.knowledgeZipFiles', 'ZIP files'),
              extensions: ['zip']
            }
          ],
          properties: ['openFile']
        }
  const parent = BrowserWindow.fromWebContents(event.sender)
  const picked = parent
    ? await dialog.showOpenDialog(parent, options)
    : await dialog.showOpenDialog(options)
  const path = picked.canceled ? undefined : picked.filePaths[0]
  const source = path ? await imports.importSourceAt(path) : null
  return source?.kind === kind ? source : null
}

export function registerOctotekKnowledgeImportHandlers(ipc: IpcHandleRegistrar): void {
  ipc.handle('octotekKnowledge:groups', () => imports.listKnowledgeGroups())
  ipc.handle('octotekKnowledge:openGroupsConsole', () => imports.openKnowledgeGroupsConsole())
  ipc.handle('octotekKnowledge:chooseImportSource', (event, value: unknown) => {
    const kind = importKindArg(value)
    return kind ? chooseSource(event, kind) : null
  })
  ipc.handle('octotekKnowledge:importSources', async (_event, value: unknown) => {
    const found: KbImportSource[] = []
    for (const entry of Array.isArray(value) ? value.slice(0, MAX_DROPPED_PATHS) : []) {
      const path = filePathArg(entry)
      const source = path ? await imports.importSourceAt(path) : null
      if (source) {
        found.push(source)
      }
    }
    return found
  })
  ipc.handle(
    'octotekKnowledge:importPlan',
    (_event, scopeValue: unknown, targetValue: unknown, sourceValue: unknown) => {
      const scope = scopeArg(scopeValue)
      const targetId = idArg(targetValue)
      const path = isRecord(sourceValue) ? filePathArg(sourceValue.path) : null
      const kind = isRecord(sourceValue) ? importKindArg(sourceValue.kind) : null
      return scope && targetId && path && kind
        ? imports.planImport(scope, targetId, path, kind)
        : INVALID
    }
  )
  ipc.handle('octotekKnowledge:importStart', (_event, scopeValue: unknown, value: unknown) => {
    const scope = scopeArg(scopeValue)
    const planId = idArg(value)
    return scope && planId ? imports.startImport(scope, planId) : INVALID
  })
  ipc.handle('octotekKnowledge:importJobs', () => imports.importJobs())
  ipc.handle('octotekKnowledge:importJobReport', (_event, value: unknown) => {
    const jobId = idArg(value)
    return (jobId ? imports.importJobReport(jobId) : null) ?? []
  })
  ipc.handle('octotekKnowledge:importCancel', (_event, value: unknown) => {
    const jobId = idArg(value)
    if (jobId) {
      imports.cancelImportJob(jobId)
    }
  })
  ipc.handle('octotekKnowledge:importDismiss', (_event, value: unknown) => {
    const jobId = idArg(value)
    if (jobId) {
      imports.dismissImportJob(jobId)
    }
  })
  ipc.handle('octotekKnowledge:imports', (_event, value: unknown) => {
    const scope = scopeArg(value)
    return scope ? imports.listImports(scope) : INVALID
  })
  ipc.handle('octotekKnowledge:importReport', (_event, scopeValue: unknown, value: unknown) => {
    const scope = scopeArg(scopeValue)
    const importIds = idListArg(value, MAX_IMPORT_PARTS)
    return scope && importIds ? imports.importReport(scope, importIds) : INVALID
  })
}
