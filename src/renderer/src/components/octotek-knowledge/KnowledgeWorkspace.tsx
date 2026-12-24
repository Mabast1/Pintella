import React, { useCallback, useRef, useState } from 'react'
import { FolderPlus, Upload } from 'lucide-react'
import { toast } from 'sonner'
import {
  RailPageHeader,
  RailPagePrimaryButton,
  RailPageRefreshButton,
  RailPageSecondaryButton
} from '@/components/rail-page/RailPageHeader'
import { RailPageBody } from '@/components/rail-page/RailPage'
import { useTranslate } from '@/i18n/use-translate'
import { useOsFileDropOwner } from '@/lib/files/drop/use-os-file-drop-owner'
import { appStoreActions } from '@/store/actions'
import type { KbItem, KbSearchResult, KbStatus } from '../../../../shared/octotek/knowledge'
import type { KbLocalFile, KbScope } from '../../../../shared/octotek/knowledge-bridge'
import { KnowledgeDialogs } from './KnowledgeDialogs'
import { KnowledgeItemList } from './KnowledgeItemList'
import { KnowledgeSearchResults } from './KnowledgeSearchResults'
import { KnowledgeEmpty, KnowledgeLoadError, KnowledgeSkeleton } from './KnowledgeStates'
import { KnowledgeToolbar } from './KnowledgeToolbar'
import { KnowledgeUploadPanel } from './KnowledgeUploadPanel'
import { KnowledgeUsageLine } from './KnowledgeUsageLine'
import { crumbOf, kb, kbTrailTo, type KbCrumb } from './knowledge-client'
import { canEdit, kbErrorText } from './knowledge-labels'
import { useKnowledgeActions, type KbDialog } from './use-knowledge-actions'
import { useKnowledgeFolder } from './use-knowledge-folder'
import { useKnowledgeSearch } from './use-knowledge-search'
import { useKnowledgeUploads } from './use-knowledge-uploads'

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
  start
}: {
  scope: KbScope
  status: KbStatus
  scopeSwitch: React.ReactNode
  /** Where to open; fixtures use it to show a folder, the trash or a search. */
  start?: KnowledgeWorkspaceStart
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
  const [usageKey, setUsageKey] = useState(0)
  const [dragging, setDragging] = useState(false)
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
  const canUpload = !trashed && !searching && current !== null && canEdit(current.level)
  const canCreate =
    !trashed &&
    !searching &&
    (current
      ? canEdit(current.level)
      : personal || status.role === 'owner' || status.role === 'admin')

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

  const openResult = (result: KbSearchResult): void => {
    void kb()
      .get(scope, result.itemId)
      .then(async (found) => {
        if (!found.ok) {
          toast.error(kbErrorText(found.error, t))
          return
        }
        const steps = await kbTrailTo(scope, found.value)
        setText('')
        setTrashed(false)
        setTrail(steps)
        setHighlightId(found.value.id)
      })
  }

  const dropRef = useRef<HTMLElement | null>(null)
  const attachDrop = useOsFileDropOwner(dropRef, {
    kind: 'files',
    onFiles: (files) => {
      dragDepth.current = 0
      setDragging(false)
      if (!canUpload || !current) {
        toast.message(
          t(
            'octotek.knowledge.drop.needFolder',
            'Open a folder you can add to, then drop the files there.'
          )
        )
        return
      }
      uploads.add(localFiles(files), { parentId: current.id })
    }
  })
  const dragHasFiles = (event: React.DragEvent): boolean =>
    Array.from(event.dataTransfer.types).includes('Files')

  const place = searching ? 'search' : trashed ? 'trash' : 'browse'
  const listLabel = trashed ? t('octotek.knowledge.trash', 'Trash') : (current?.name ?? rootName)
  const body = searching ? (
    <KnowledgeSearchResults
      search={search}
      onRetry={search.retry}
      onOpen={openResult}
      onDownload={(result) => download(result.itemId, result.title)}
    />
  ) : folder.loading ? (
    <KnowledgeSkeleton />
  ) : folder.error ? (
    <KnowledgeLoadError code={folder.error} onRetry={folder.reload} />
  ) : folder.items.length === 0 && folder.shared.length === 0 ? (
    <KnowledgeEmpty
      place={trashed ? 'trash' : current ? 'folder' : 'top'}
      canUpload={canUpload}
      canCreate={canCreate}
      onUpload={chooseFiles}
      onNewFolder={() => setDialog({ kind: 'newFolder' })}
    />
  ) : (
    <KnowledgeItemList
      label={listLabel}
      items={folder.items}
      shared={folder.shared}
      personal={personal}
      trashed={trashed}
      highlightId={highlightId}
      onAction={onAction}
    />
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
      <RailPageBody className="relative">
        <div
          ref={attachDrop}
          className="flex min-h-0 flex-1 flex-col"
          onDragEnter={(event) => {
            if (dragHasFiles(event)) {
              dragDepth.current += 1
              setDragging(true)
            }
          }}
          onDragLeave={(event) => {
            if (dragHasFiles(event)) {
              dragDepth.current = Math.max(0, dragDepth.current - 1)
              setDragging(dragDepth.current > 0)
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
            {t('octotek.knowledge.drop.hint', 'Drop to upload to "{{folder}}"', {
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
        changed={changed}
        onClose={() => setDialog(null)}
      />
    </>
  )
}
