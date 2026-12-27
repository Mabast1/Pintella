import { useCallback, useState } from 'react'
import { ChevronDown, ChevronUp, Download, FileX2, FolderOpen, Info, XIcon } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle
} from '@/components/ui/sheet'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { isMainWindow } from '@/lib/workspace/ownership/window-ownership-client'
import { appStoreActions } from '@/store/actions'
import { kbSourcePagesLabel } from '../../../../../shared/octotek/knowledge-sources'
import type { KbItem } from '../../../../../shared/octotek/knowledge'
import { kb } from '../knowledge-client'
import {
  isBeingRead,
  kbErrorText,
  kbItemDate,
  kbKindLine,
  kbReadFailureText
} from '../knowledge-labels'
import { KnowledgeItemIcon } from '../KnowledgeItemIcon'
import { KnowledgeLoadError, KnowledgeMessage } from '../KnowledgeStates'
import { useKnowledgeStatus } from '../use-knowledge-status'
import { KnowledgePreviewBody, PreviewLoading } from './KnowledgePreviewBody'
import {
  closeKnowledgePreview,
  knowledgePreviewOpener,
  requestKnowledgeReveal,
  useKnowledgePreviewTarget,
  type KnowledgePreviewTarget
} from './knowledge-preview-state'
import { useKnowledgePreviewFile, usePassageWords } from './use-knowledge-preview'

/** The service answers a hidden and a deleted document alike, so the panel does too. */
const GONE = new Set(['item_not_found', 'version_not_found', 'forbidden'])

function NoticeLine({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <p
      role="status"
      className="flex shrink-0 items-center gap-2 border-b border-border bg-muted/40 px-5 py-2 text-xs text-muted-foreground"
    >
      <Info aria-hidden className="size-3.5 shrink-0" />
      {children}
    </p>
  )
}

function useNotice(item: KbItem | null, changed: boolean): string | null {
  const t = useTranslate()
  if (!item) {
    return null
  }
  if (changed) {
    return t(
      'octotek.knowledge.preview.changed',
      'This document changed after the answer was written, so the cited part may read differently now.'
    )
  }
  if (isBeingRead(item)) {
    return t(
      'octotek.knowledge.preview.beingRead',
      'Still being read. Search and colleagues can’t find it yet.'
    )
  }
  return item.file?.status === 'failed'
    ? t(
        'octotek.knowledge.preview.notSearchable',
        '{{reason}}. Search and colleagues can’t find it.',
        { reason: kbReadFailureText(item.file.errorCode, t) }
      )
    : null
}

function CitedBar({
  target,
  index,
  unmarked,
  onStep
}: {
  target: KnowledgePreviewTarget
  index: number
  unmarked: boolean
  onStep: (index: number) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const passages = target.passages ?? []
  const passage = passages[index]
  if (!passage) {
    return null
  }
  const label = kbSourcePagesLabel({ title: target.title, passages: [passage] }, t)
  // A slide without a title is headed "Slide 3", which the label already says.
  const heading = passage.heading?.toLowerCase() === label?.toLowerCase() ? null : passage.heading
  const place = [label, heading].filter(Boolean).join(' · ')
  return (
    <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border px-5 text-xs">
      <span aria-hidden className="size-2 shrink-0 rounded-full bg-annotation-highlight" />
      <span className="shrink-0 font-medium">
        {target.usedAt === undefined
          ? t('octotek.knowledge.preview.match', 'Match')
          : t('octotek.knowledge.preview.usedHere', 'Used in the answer')}
      </span>
      <span className="min-w-0 flex-1 truncate text-muted-foreground" title={place}>
        {place}
        {unmarked
          ? `${place ? ' · ' : ''}${t('octotek.knowledge.preview.unmarked', 'the exact words could not be marked')}`
          : ''}
      </span>
      {passages.length > 1 ? (
        <div className="flex shrink-0 items-center gap-0.5 text-muted-foreground">
          <span className="pe-1 tabular-nums" aria-live="polite">
            {t('octotek.knowledge.preview.passageCount', '{{number}} of {{total}}', {
              number: index + 1,
              total: passages.length
            })}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            disabled={index === 0}
            aria-label={t('octotek.knowledge.preview.previousPassage', 'Previous passage')}
            onClick={() => onStep(index - 1)}
          >
            <ChevronUp />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            disabled={index === passages.length - 1}
            aria-label={t('octotek.knowledge.preview.nextPassage', 'Next passage')}
            onClick={() => onStep(index + 1)}
          >
            <ChevronDown />
          </Button>
        </div>
      ) : null}
    </div>
  )
}

function Preview({ target }: { target: KnowledgePreviewTarget }): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const status = useKnowledgeStatus()
  const { state, reload } = useKnowledgePreviewFile(target)
  const [index, setIndex] = useState(0)
  const [unmarked, setUnmarked] = useState(false)
  const preview = state.phase === 'ready' ? state.preview : null
  const item = preview?.item ?? null
  const changed =
    target.usedAt !== undefined &&
    item?.file != null &&
    Date.parse(item.file.createdAt) > target.usedAt
  const passage = usePassageWords(
    target,
    target.passages?.[index] ?? null,
    preview?.bytes != null && !changed
  )
  const notice = useNotice(item, changed)
  const onMarked = useCallback((found: boolean) => setUnmarked(!found), [])
  const name = item?.name ?? target.title
  const path = (item?.path ?? target.path ?? []).join(' / ')
  const details = item
    ? [path, kbKindLine(item, t), kbItemDate(item, locale)].filter(Boolean).join(' · ')
    : path
  const reachable =
    target.scope === 'private' || target.orgId === null || target.orgId === status?.orgId
  const canReveal = !target.inFolder && item !== null && reachable && isMainWindow()

  const download = (): void => {
    void kb()
      .download(target.scope, target.itemId, name, target.orgId)
      .then((saved) => {
        if (saved.ok) {
          toast.success(t('octotek.knowledge.toast.downloaded', 'Downloaded "{{name}}"', { name }))
        } else if (saved.error !== 'canceled') {
          toast.error(kbErrorText(saved.error, t))
        }
      })
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <header className="flex shrink-0 items-center gap-3 border-b border-border py-3 ps-5 pe-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
          <KnowledgeItemIcon item={{ kind: 'file', name }} className="size-4.5" />
        </span>
        <div className="min-w-0 flex-1">
          <SheetTitle>
            <span className="block truncate text-sm" title={name}>
              {name}
            </span>
          </SheetTitle>
          <SheetDescription>
            <span className="block truncate text-xs" title={details}>
              {details || t('octotek.knowledge.title', 'Knowledge')}
            </span>
          </SheetDescription>
        </div>
        {canReveal ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              requestKnowledgeReveal({ scope: target.scope, itemId: target.itemId })
              closeKnowledgePreview()
              appStoreActions.openKnowledgePage()
            }}
          >
            <FolderOpen className="size-3.5" />
            {t('octotek.knowledge.preview.showInFolder', 'Show in folder')}
          </Button>
        ) : null}
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!preview?.bytes}
          onClick={download}
        >
          <Download className="size-3.5" />
          {t('octotek.knowledge.action.download', 'Download')}
        </Button>
        <SheetClose asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-toolbar"
            aria-label={t('octotek.knowledge.preview.close', 'Close preview')}
          >
            <XIcon className="size-4" />
          </Button>
        </SheetClose>
      </header>
      {preview?.bytes ? (
        <CitedBar
          target={target}
          index={index}
          unmarked={unmarked}
          onStep={(next) => {
            setUnmarked(false)
            setIndex(next)
          }}
        />
      ) : null}
      {notice ? <NoticeLine>{notice}</NoticeLine> : null}
      <div className="flex min-h-0 flex-1 flex-col [&>*]:min-h-0 [&>*]:flex-1">
        {state.phase === 'loading' ? (
          <PreviewLoading />
        ) : state.phase === 'error' && GONE.has(state.code) ? (
          <KnowledgeMessage
            role="alert"
            icon={<FileX2 />}
            title={t('octotek.knowledge.preview.gone', 'This document isn’t available')}
          >
            {t(
              'octotek.knowledge.preview.goneBody',
              'It may have been deleted, or it is no longer shared with you.'
            )}
          </KnowledgeMessage>
        ) : state.phase === 'error' ? (
          <KnowledgeLoadError code={state.code} onRetry={reload} />
        ) : (
          <KnowledgePreviewBody
            preview={state.preview}
            passage={passage}
            onMarked={onMarked}
            onDownload={download}
          />
        )}
      </div>
    </div>
  )
}

export default function KnowledgePreviewSheet(): React.JSX.Element {
  const target = useKnowledgePreviewTarget()
  // Keeps the document in place while the panel slides away.
  const [shown, setShown] = useState(target)
  if (target && target !== shown) {
    setShown(target)
  }
  return (
    <Sheet open={target !== null} onOpenChange={(open) => !open && closeKnowledgePreview()}>
      <SheetContent
        showCloseButton={false}
        tabIndex={-1}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (event.currentTarget instanceof HTMLElement) {
            event.currentTarget.focus()
          }
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          // Something already took the keyboard, like the row "Show in folder" went to.
          if (!document.activeElement || document.activeElement === document.body) {
            knowledgePreviewOpener()?.focus({ preventScroll: true })
          }
        }}
        onEscapeKeyDown={(event) => {
          // The find bar closes first; the next Escape closes the panel.
          if (event.target instanceof Element && event.target.closest('[data-knowledge-find]')) {
            event.preventDefault()
          }
        }}
        className="w-[min(64rem,calc(100vw-3rem))] sm:max-w-none"
      >
        {shown ? (
          <Preview
            key={`${shown.orgId ?? ''}:${shown.itemId}:${shown.passages?.[0]?.chunkIndex ?? ''}`}
            target={shown}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  )
}
