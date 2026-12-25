import React from 'react'
import { Ban, CloudOff, FolderOpen, LibraryBig, Lock, Trash2, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ItemGridSkeleton } from '@/components/item-grid/ItemGridSkeleton'
import type { ItemLayout } from '@/components/item-grid/use-item-layout'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { LIST_TABLE_HEADER_CLASS } from '@/lib/list-interaction/list-table-layout'
import { OrcaSignInButton, OrcaSignInWaitNotice } from '../orca-profiles/OrcaSignInProgress'
import { KNOWLEDGE_GRID_CLASS, KNOWLEDGE_HIDE_NARROW } from './KnowledgeItemRow'
import { kbErrorText } from './knowledge-labels'

function SkeletonBar({ className }: { className?: string }): React.JSX.Element {
  return (
    <div
      className={cn('animate-pulse rounded bg-muted/60 motion-reduce:animate-none', className)}
    />
  )
}

const SKELETON_ROWS = ['w-40', 'w-56', 'w-32', 'w-48', 'w-36', 'w-52'] as const

function SkeletonRows(): React.JSX.Element {
  return (
    <>
      <div className={cn(KNOWLEDGE_GRID_CLASS, LIST_TABLE_HEADER_CLASS)}>
        <SkeletonBar className="h-2.5 w-12" />
        <SkeletonBar className={cn('h-2.5 w-10', KNOWLEDGE_HIDE_NARROW)} />
        <SkeletonBar className={cn('h-2.5 w-14', KNOWLEDGE_HIDE_NARROW)} />
        <span />
      </div>
      <div className="divide-y divide-border/50">
        {SKELETON_ROWS.map((width) => (
          <div
            key={width}
            className={cn(
              KNOWLEDGE_GRID_CLASS,
              'min-h-11 items-center gap-3 px-(--rail-page-gutter) py-2'
            )}
          >
            <div className="flex items-center gap-2.5">
              <SkeletonBar className="size-4" />
              <SkeletonBar className={cn('h-3.5', width)} />
            </div>
            <SkeletonBar className={cn('h-3 w-20', KNOWLEDGE_HIDE_NARROW)} />
            <SkeletonBar className={cn('h-3 w-16', KNOWLEDGE_HIDE_NARROW)} />
            <span />
          </div>
        ))}
      </div>
    </>
  )
}

export function KnowledgeSkeleton({ layout }: { layout: ItemLayout }): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={t('octotek.knowledge.loading', 'Loading Knowledge')}
      className="min-h-0 flex-1 overflow-hidden"
    >
      {layout === 'grid' ? <ItemGridSkeleton /> : <SkeletonRows />}
    </div>
  )
}

/** One centered message with at most one way forward. */
export function KnowledgeMessage({
  icon,
  title,
  children,
  action,
  role
}: {
  icon: React.ReactNode
  title: string
  children?: React.ReactNode
  action?: React.ReactNode
  role?: 'alert' | 'status'
}): React.JSX.Element {
  return (
    <div
      role={role}
      className="flex min-h-72 flex-1 flex-col items-center justify-center gap-3 px-(--rail-page-gutter) py-8 text-center"
    >
      <span className="text-muted-foreground [&>svg]:size-8" aria-hidden>
        {icon}
      </span>
      <div className="space-y-1">
        <h2 className="text-sm font-semibold">{title}</h2>
        {children ? (
          <div className="mx-auto max-w-sm text-xs leading-5 text-muted-foreground">{children}</div>
        ) : null}
      </div>
      {action}
    </div>
  )
}

export function KnowledgeSignedOut(): React.JSX.Element {
  const t = useTranslate()
  return (
    <KnowledgeMessage
      icon={<LibraryBig />}
      title={t('octotek.knowledge.signedOut.title', 'Sign in to open Knowledge')}
      action={
        <>
          <OrcaSignInButton size="sm">
            {t('octotek.knowledge.signedOut.action', 'Sign in')}
          </OrcaSignInButton>
          <OrcaSignInWaitNotice className="justify-center" />
        </>
      }
    >
      {t(
        'octotek.knowledge.signedOut.body',
        'Knowledge holds the files your organization shares, and your own library. Sign in to browse, upload and search them.'
      )}
    </KnowledgeMessage>
  )
}

export function KnowledgeNotAvailable({ onRetry }: { onRetry: () => void }): React.JSX.Element {
  const t = useTranslate()
  return (
    <KnowledgeMessage
      icon={<CloudOff />}
      title={t('octotek.knowledge.notAvailable.title', 'Knowledge is not available right now')}
      action={
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          {t('octotek.knowledge.retry', 'Retry')}
        </Button>
      }
    >
      {t(
        'octotek.knowledge.notAvailable.body',
        'The service could not be reached, or it is not turned on for your account yet.'
      )}
    </KnowledgeMessage>
  )
}

/** A folder that could not be loaded, in plain words by its refusal code. */
export function KnowledgeLoadError({
  code,
  onRetry
}: {
  code: string
  onRetry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const retry = (
    <Button type="button" variant="outline" size="sm" onClick={onRetry}>
      {t('octotek.knowledge.retry', 'Retry')}
    </Button>
  )
  if (code === 'org_suspended') {
    return (
      <KnowledgeMessage
        role="alert"
        icon={<Ban />}
        title={t('octotek.knowledge.suspended.title', 'This organization is paused')}
      >
        {t(
          'octotek.knowledge.suspended.body',
          'Its files are kept, but nobody can open them until the organization is turned back on. Contact OctoTEK or your admin.'
        )}
      </KnowledgeMessage>
    )
  }
  if (code === 'forbidden') {
    return (
      <KnowledgeMessage
        role="alert"
        icon={<Lock />}
        title={t('octotek.knowledge.forbidden.title', 'You do not have access to this')}
      >
        {t(
          'octotek.knowledge.forbidden.body',
          'Ask a manager of this folder to share it with you.'
        )}
      </KnowledgeMessage>
    )
  }
  if (code === 'network_error') {
    return (
      <KnowledgeMessage
        role="alert"
        icon={<CloudOff />}
        title={t('octotek.knowledge.offline.title', 'You appear to be offline')}
        action={retry}
      >
        {t('octotek.knowledge.offline.body', 'Check your connection, then try again.')}
      </KnowledgeMessage>
    )
  }
  return (
    <KnowledgeMessage
      role="alert"
      icon={<CloudOff />}
      title={t('octotek.knowledge.loadFailed.title', 'This could not be loaded')}
      action={retry}
    >
      {kbErrorText(code, t)}
    </KnowledgeMessage>
  )
}

export function KnowledgeSupportedTypes(): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      {t(
        'octotek.knowledge.supportedTypes',
        'PDF, Word, PowerPoint, Excel, CSV, web pages, Markdown and text files, up to 25 MB each.'
      )}
    </>
  )
}

export function KnowledgeTrashNotice(): React.JSX.Element {
  const t = useTranslate()
  return (
    <p className="px-(--rail-page-gutter) py-2 text-xs text-muted-foreground">
      {t('octotek.knowledge.trashNotice', 'Items are deleted for good after 30 days in the trash.')}
    </p>
  )
}

export function KnowledgeEmpty({
  place,
  canUpload,
  canCreate,
  onUpload,
  onNewFolder
}: {
  place: 'top' | 'folder' | 'trash'
  canUpload: boolean
  canCreate: boolean
  onUpload: () => void
  onNewFolder: () => void
}): React.JSX.Element {
  const t = useTranslate()
  if (place === 'trash') {
    return (
      <KnowledgeMessage
        icon={<Trash2 />}
        title={t('octotek.knowledge.empty.trashTitle', 'The trash is empty')}
      >
        {t(
          'octotek.knowledge.empty.trashBody',
          'Files and folders you move to the trash show here.'
        )}
      </KnowledgeMessage>
    )
  }
  if (place === 'top') {
    return (
      <KnowledgeMessage
        icon={<LibraryBig />}
        title={t('octotek.knowledge.empty.topTitle', 'Nothing here yet')}
        action={
          canCreate ? (
            <Button type="button" size="sm" onClick={onNewFolder}>
              {t('octotek.knowledge.newFolder', 'New folder')}
            </Button>
          ) : undefined
        }
      >
        {canCreate
          ? t(
              'octotek.knowledge.empty.topBodyCreate',
              'Start with a folder, then upload files into it.'
            )
          : t(
              'octotek.knowledge.empty.topBodyWait',
              'Folders shared with you will show here. An owner or admin can create the first one.'
            )}
      </KnowledgeMessage>
    )
  }
  return (
    <KnowledgeMessage
      icon={canUpload ? <Upload /> : <FolderOpen />}
      title={t('octotek.knowledge.empty.folderTitle', 'This folder is empty')}
      action={
        canUpload ? (
          <Button type="button" size="sm" onClick={onUpload}>
            {t('octotek.knowledge.chooseFiles', 'Choose files')}
          </Button>
        ) : undefined
      }
    >
      {canUpload ? (
        <>
          <p>
            {t(
              'octotek.knowledge.empty.folderBody',
              'Drop files here, or choose them from your computer.'
            )}
          </p>
          <p>
            <KnowledgeSupportedTypes />
          </p>
        </>
      ) : (
        t('octotek.knowledge.empty.folderBodyViewer', 'Nothing has been added here yet.')
      )}
    </KnowledgeMessage>
  )
}
