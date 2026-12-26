import React, { useCallback, useRef, useState } from 'react'
import { FolderPlus, Upload } from 'lucide-react'
import { toast } from 'sonner'
import {
  RailPageHeader,
  RailPagePrimaryButton,
  RailPageRefreshButton,
  RailPageSecondaryButton
} from '@/components/rail-page/RailPageHeader'
import { useItemLayout } from '@/components/item-grid/use-item-layout'
import { RailPageBody } from '@/components/rail-page/RailPage'
import { useTranslate } from '@/i18n/use-translate'
import { useOsFileDropOwner } from '@/lib/files/drop/use-os-file-drop-owner'
import { appStoreActions } from '@/store/actions'
import {
  kbHasFeature,
  type KbItem,
  type KbSearchResult,
  type KbStatus
} from '../../../../shared/octotek/knowledge'
import type { KbLocalFile, KbScope } from '../../../../shared/octotek/knowledge-bridge'
import { KnowledgeDialogs } from './KnowledgeDialogs'
import { KnowledgeImportMenu } from './KnowledgeImportMenu'
import { KnowledgeItemGrid } from './KnowledgeItemGrid'
import { KnowledgeItemList } from './KnowledgeItemList'
import { KnowledgeSearchResults } from './KnowledgeSearchResults'
import {
  KnowledgeEmpty,
  KnowledgeLoadError,
  KnowledgeSkeleton,
  KnowledgeTrashNotice
} from './KnowledgeStates'
import { KnowledgeToolbar } from './KnowledgeToolbar'
import { kbDropKind, type KbDropKind } from './knowledge-drop-hint'
import { KnowledgeUploadPanel } from './KnowledgeUploadPanel'
import { KnowledgeUsageLine } from './KnowledgeUsageLine'
import { crumbOf, kb, type KbCrumb } from './knowledge-client'
import { canEdit } from './knowledge-labels'
import { openKnowledgePreview, requestKnowledgeReveal } from './preview/knowledge-preview-state'
import { useKnowledgeActions, type KbDialog } from './use-knowledge-actions'
import { useKnowledgeFolder } from './use-knowledge-folder'
import { useKnowledgeImports } from './use-knowledge-imports'
import { useKnowledgeReveal } from './use-knowledge-reveal'
import { useKnowledgeSearch } from './use-knowledge-search'
import { useKnowledgeUploads } from './use-knowledge-uploads'
import { useKnowledgeWatch } from './use-knowledge-watch'

/** Dropped files as paths: the main process reads them, the page never holds their bytes. */
function localFiles(files: readonly File[]): KbLocalFile[] {
  const fs = window.api?.fs
  const getPathForFile = fs && 'getPathForFile' in fs ? fs.getPathForFile : undefined
  const found: KbLocalFile[] = []
  for (const file of files) {
    try {
      const path = getPathForFile?.(file)
      if (path) {
        found.push({ path, name: file.name, bytes: file.size })
      }
    } catch {
      // A virtual file has no path on this computer.
    }
  }
  return found
}

export type KnowledgeWorkspaceStart = { trail?: KbCrumb[]; trashed?: boolean; query?: string }

/** One library (an organization's, or the person's own): browse, search, upload and manage it. */
export function KnowledgeWorkspace({
  scope,
  status,
  scopeSwitch,
  start,
  reveal = null
}: {
  scope: KbScope
  status: KbStatus
  scopeSwitch: React.ReactNode
  /** Where to open; fixtures use it to show a folder, the trash or a search. */
  start?: KnowledgeWorkspaceStart
  /** A file to show in its folder. */
  reveal?: string | null
}): React.JSX.Element {
  const t = useTranslate()
  const personal = status.personal
  const rootName = personal
    ? t('octotek.knowledge.myLibrary', 'My library')
    : (status.orgName ?? t('octotek.knowledge.title', 'Knowledge'))
  const [trail, setTrail] = useState<KbCrumb[]>(start?.trail ?? [])
  const [trashed, setTrashed] = useState(start?.trashed ?? false)
  const [text, setText] = useState(start?.query ?? '')
  const [highlightId, setHighlightId] = useState<string | null>(null)
  const [dialog, setDialog] = useState<KbDialog | null>(null)
  const [layout, setLayout] = useItemLayout('knowledge')
  const [usageKey, setUsageKey] = useState(0)
  const [dragging, setDragging] = useState<KbDropKind | null>(null)
  const dragDepth = useRef(0)
  const current = trail.at(-1) ?? null
  const folder = useKnowledgeFolder(scope, trashed ? null : (current?.id ?? null), trashed)
  const reloadFolder = folder.reload
  const changed = useCallback(() => {
    reloadFolder()
    setUsageKey((key) => key + 1)
  }, [reloadFolder])
  const uploads = useKnowledgeUploads(scope, status.maxFileBytes, changed)
  const search = useKnowledgeSearch(scope, text)
  const searching = search.query !== ''
  const isAdmin = status.role === 'owner' || status.role === 'admin'
  const canUpload = !trashed && !searching && current !== null && canEdit(current.level)
  const canCreate =
    !trashed && !searching && (current ? canEdit(current.level) : personal || isAdmin)

  const canImport = kbHasFeature(status, 'imports')
  const imports = useKnowledgeImports({
    scope,
    enabled: canImport,
    orgName: status.orgName ?? rootName,
    personal,
    onChanged: changed
  })
  const watch = useKnowledgeWatch({
    scope,
    enabled: canImport,
    orgName: status.orgName ?? rootName,
    personal,
    onChanged: changed
  })
  const openFolder = useCallback((item: KbItem) => {
    setHighlightId(null)
    setTrail((steps) => [...steps, crumbOf(item)])
  }, [])
  const { onAction, download } = useKnowledgeActions({
    scope,
    openFolder,
    openDialog: setDialog,
    addUploads: uploads.add,
    changed
  })

  const chooseFiles = (): void => {
    if (current) {
      void kb()
        .chooseFiles()
        .then((files) => uploads.add(files, { parentId: current.id }))
    }
  }

  useKnowledgeReveal(scope, reveal, (steps, itemId) => {
    setText('')
    setTrashed(false)
    setTrail(steps)
    setHighlightId(itemId)
  })
  const openResult = (result: KbSearchResult): void =>
    openKnowledgePreview({
      scope,
      orgId: null,
      itemId: result.itemId,
      title: result.title,
      path: result.path,
      passages: [result]
    })

  const dropRef = useRef<HTMLElement | null>(null)
  const attachDrop = useOsFileDropOwner(dropRef, {
    kind: 'files',
    onFiles: (files) => {
      dragDepth.current = 0
      setDragging(null)
      if (!canUpload || !current) {
        toast.message(
          t(
            'octotek.knowledge.drop.needFolder',
            'Open a folder you can add to, then drop the files there.'
          )
        )
        return
      }
      const dropped = localFiles(files)
      const target = current
      if (!canImport) {
        uploads.add(dropped, { parentId: target.id })
        return
      }
      // A folder or a ZIP file is imported with its tree; anything else uploads as before.
      void kb()
        .importSources(dropped.map((file) => file.path))
        .catch(() => [])
        .then((sources) => {
          const taken = new Set(sources.map((source) => source.path))
          uploads.add(
            dropped.filter((file) => !taken.has(file.path)),
            { parentId: target.id }
          )
          if (sources.length > 0) {
            imports.begin(sources[0], target)
          }
          if (sources.length > 1) {
            toast.message(
              t(
                'octotek.knowledge.import.oneAtATime',
                'One folder or ZIP file is imported at a time. Drop the others after this one.'
              )
            )
          }
        })
    }
  })
  const dragHasFiles = (event: React.DragEvent): boolean =>
    Array.from(event.dataTransfer.types).includes('Files')

  const place = searching ? 'search' : trashed ? 'trash' : 'browse'
  const listLabel = trashed ? t('octotek.knowledge.trash', 'Trash') : (current?.name ?? rootName)
  const trashNotice =
    trashed && kbHasFeature(status, 'trashExpires') ? <KnowledgeTrashNotice /> : null
  const ItemView = layout === 'grid' ? KnowledgeItemGrid : KnowledgeItemList
  const body = searching ? (
    <KnowledgeSearchResults
      search={search}
      withDrive={watch.driveLiveSearch}
      onRetry={search.retry}
      onOpen={openResult}
      onReveal={({ itemId }) => requestKnowledgeReveal({ scope, itemId })}
      onDownload={(result) => download(result.itemId, result.title)}
    />
  ) : folder.loading ? (
    <KnowledgeSkeleton layout={layout} />
  ) : folder.error ? (
    <KnowledgeLoadError code={folder.error} onRetry={folder.reload} />
  ) : folder.items.length === 0 && folder.shared.length === 0 ? (
    <>
      {trashNotice}
      <KnowledgeEmpty
        place={trashed ? 'trash' : current ? 'folder' : 'top'}
        canUpload={canUpload}
        canCreate={canCreate}
        onUpload={chooseFiles}
        onNewFolder={() => setDialog({ kind: 'newFolder' })}
      />
    </>
  ) : (
    <>
      {trashNotice}
      <ItemView
        label={listLabel}
        items={folder.items}
        shared={folder.shared}
        personal={personal}
        trashed={trashed}
        highlightId={highlightId}
        onAction={onAction}
      />
    </>
  )

  return (
    <>
      <RailPageHeader
        title={t('octotek.knowledge.title', 'Knowledge')}
        close={{
          label: t('octotek.knowledge.close', 'Close Knowledge'),
          tooltip: t('octotek.knowledge.closeTooltip', 'Close'),
          onClose: appStoreActions.closeKnowledgePage
        }}
        scope={scopeSwitch}
        meta={
          personal ? t('octotek.knowledge.onlyYou', 'Only you can see your library') : undefined
        }
        actions={
          <>
            <RailPageRefreshButton
              label={t('octotek.knowledge.refresh', 'Refresh')}
              busy={folder.loading}
              onRefresh={changed}
            />
            <RailPageSecondaryButton
              icon={<FolderPlus className="size-3.5" />}
              label={t('octotek.knowledge.newFolder', 'New folder')}
              aria-label={t('octotek.knowledge.newFolder', 'New folder')}
              disabled={!canCreate}
              onClick={() => setDialog({ kind: 'newFolder' })}
            />
            {canImport ? (
              <KnowledgeImportMenu
                disabled={!canUpload || !current}
                onChoose={(kind) => current && imports.choose(kind, current)}
                onWatchFolder={() => current && watch.chooseFolder(current)}
                onDrive={() => watch.openDrive(canUpload ? current : null)}
                onWatched={watch.openList}
                onRecent={imports.openRecent}
              />
            ) : null}
            <RailPagePrimaryButton
              icon={<Upload className="size-3.5" />}
              label={t('octotek.knowledge.upload.action', 'Upload')}
              aria-label={t('octotek.knowledge.upload.action', 'Upload')}
              disabled={!canUpload}
              title={
                canUpload || trashed || searching
                  ? undefined
                  : current
                    ? t(
                        'octotek.knowledge.upload.viewerHint',
                        'You can view this folder, not add to it'
                      )
                    : t('octotek.knowledge.upload.topHint', 'Open a folder to upload files into it')
              }
              onClick={chooseFiles}
            />
          </>
        }
      />
      <KnowledgeToolbar
        rootName={rootName}
        trail={trail}
        place={place}
        layout={layout}
        onLayout={setLayout}
        query={text}
        onQuery={setText}
        onNavigate={(index) => {
          setText('')
          setTrashed(false)
          setHighlightId(null)
          setTrail((steps) => steps.slice(0, index + 1))
        }}
        onToggleTrash={() => {
          setText('')
          setHighlightId(null)
          setTrashed((value) => !value)
        }}
      />
      {imports.rows}
      {watch.row}
      <RailPageBody className="relative">
        <div
          ref={attachDrop}
          className="flex min-h-0 flex-1 flex-col"
          onDragEnter={(event) => {
            if (dragHasFiles(event)) {
              dragDepth.current += 1
              setDragging(canImport ? kbDropKind(Array.from(event.dataTransfer.items)) : 'upload')
            }
          }}
          onDragLeave={(event) => {
            if (dragHasFiles(event)) {
              dragDepth.current = Math.max(0, dragDepth.current - 1)
              setDragging((kind) => (dragDepth.current > 0 ? kind : null))
            }
          }}
        >
          {body}
        </div>
        {dragging && canUpload ? (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded-lg border border-dashed border-ring bg-background/80 text-sm font-medium"
          >
            {dragging === 'import'
              ? t('octotek.knowledge.drop.hintImport', 'Drop to import into "{{folder}}"', {
                  folder: current?.name ?? ''
                })
              : dragging === 'add'
                ? t('octotek.knowledge.drop.hintAdd', 'Drop to add to "{{folder}}"', {
                    folder: current?.name ?? ''
                  })
                : t('octotek.knowledge.drop.hint', 'Drop to upload to "{{folder}}"', {
                    folder: current?.name ?? ''
                  })}
          </div>
        ) : null}
        <KnowledgeUploadPanel rows={uploads.rows} onClose={uploads.clearFinished} />
      </RailPageBody>
      <KnowledgeUsageLine scope={scope} refreshKey={usageKey} />
      <KnowledgeDialogs
        dialog={dialog}
        scope={scope}
        parentId={current?.id ?? null}
        orgName={status.orgName ?? rootName}
        groups={!personal && kbHasFeature(status, 'groups') ? { canManage: isAdmin } : undefined}
        changed={changed}
        onClose={() => setDialog(null)}
      />
      {imports.dialogs}
      {watch.dialogs}
    </>
  )
}
