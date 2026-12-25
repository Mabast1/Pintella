import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { DocumentArtwork, type DocumentArtworkKind } from '@/components/item-grid/DocumentArtwork'
import {
  ITEM_CARD_CLASS,
  ITEM_CARD_PICTURE_CLASS,
  ITEM_CARD_SELECTED_CLASS
} from '@/components/item-grid/item-grid-classes'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { getSelectionIntent } from '@/lib/list-interaction/list-multi-selection'
import { isPortaledRowMenuClick } from '@/lib/list-interaction/list-row-interaction'
import type { ArtifactListItem } from '../../../../shared/artifacts/artifacts'
import { artifactFileName } from '../../../../shared/artifacts/artifact-name'
import { formatBytesOneDecimal } from '../../../../shared/text/format-bytes'
import {
  artifactName,
  artifactRemainingMs,
  artifactTypeLabel,
  formatArtifactExpiry,
  formatArtifactUpdatedAt,
  formatArtifactUpdatedCompact
} from './artifact-display-labels'
import {
  ArtifactActionsButton,
  ArtifactContextMenuContent,
  artifactRowActions
} from './ArtifactRowMenus'
import { useArtifactPreviewPicture } from './use-artifact-preview-picture'

const EXPIRES_SOON_MS = 7 * 24 * 60 * 60 * 1000

function artworkKind(contentType: string): DocumentArtworkKind {
  return contentType === 'text/html' ? 'web' : contentType === 'text/markdown' ? 'text' : 'file'
}

export function ArtifactCard({
  item,
  deleting,
  deleteDisabled,
  isSelected,
  checked,
  selecting,
  selectArtifact,
  toggleChecked,
  deleteArtifact
}: {
  item: ArtifactListItem
  deleting: boolean
  deleteDisabled: boolean
  /** Open in the drawer. */
  isSelected: boolean
  /** Checked for a bulk action. */
  checked: boolean
  selecting: boolean
  selectArtifact: (slug: string) => void
  toggleChecked: (slug: string, range: boolean) => void
  deleteArtifact: (item: ArtifactListItem) => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const { slug, updatedAt, expiresAt, byteSize, sourceContentType } = item.artifact
  const name = artifactName(item)
  const fileName = artifactFileName(item.artifact)
  // An unreadable date stays false for both: the card then makes no claim about expiry.
  const remainingMs = artifactRemainingMs(expiresAt)
  const expired = remainingMs <= 0
  const { cardRef, picture } = useArtifactPreviewPicture(item, expired)
  const actions = artifactRowActions(item, deleteDisabled, deleteArtifact, t)
  const facts = `${artifactTypeLabel(item, t)} · ${formatArtifactUpdatedCompact(updatedAt, t, intlLocale)}`

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        {/* Like a list row: the checkbox, the name and the menu are sibling controls, and a click
            anywhere else on the card opens it. */}
        <div
          ref={cardRef}
          role="listitem"
          data-artifact-card=""
          data-current={isSelected ? 'true' : undefined}
          className={cn(
            ITEM_CARD_CLASS,
            'cursor-pointer',
            (isSelected || checked) && ITEM_CARD_SELECTED_CLASS
          )}
          onMouseDown={(event) => {
            if (event.shiftKey) {
              event.preventDefault()
            }
          }}
          onClick={(event) => {
            if (isPortaledRowMenuClick(event)) {
              return
            }
            const intent = getSelectionIntent(event, navigator.userAgent.includes('Mac'))
            if (intent !== 'replace') {
              toggleChecked(slug, intent === 'range')
              return
            }
            selectArtifact(slug)
          }}
        >
          <div className={ITEM_CARD_PICTURE_CLASS}>
            <DocumentArtwork kind={artworkKind(sourceContentType)} seed={slug} />
            {picture ? (
              <img
                src={picture}
                alt=""
                draggable={false}
                className="absolute inset-0 size-full object-cover object-top motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-200"
              />
            ) : null}
            {remainingMs <= EXPIRES_SOON_MS ? (
              <Badge
                variant="compactMuted"
                className="absolute right-2 bottom-2 border border-border/70 bg-card text-card-foreground"
              >
                {formatArtifactExpiry(expiresAt, t, intlLocale)}
              </Badge>
            ) : null}
            <span
              className={cn(
                'absolute top-2 left-2 flex rounded-sm bg-card shadow-xs',
                !selecting &&
                  'pointer-events-none opacity-0 group-focus-within/item-card:pointer-events-auto group-focus-within/item-card:opacity-100 group-hover/item-card:pointer-events-auto group-hover/item-card:opacity-100'
              )}
            >
              <Checkbox
                checked={checked}
                aria-label={t(
                  'auto.components.artifacts.ArtifactListRow.select',
                  'Select {{name}}',
                  { name }
                )}
                onClick={(event) => {
                  event.stopPropagation()
                  event.preventDefault()
                  toggleChecked(slug, event.shiftKey)
                }}
              />
            </span>
          </div>
          <div className="flex min-w-0 items-start gap-1 py-2.5 ps-3 pe-1.5">
            <div className="min-w-0 flex-1 space-y-0.5">
              {/* The keyboard path to open the card: its click reaches the card. */}
              <button
                type="button"
                className="block max-w-full truncate rounded-sm text-left text-sm font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                title={name}
              >
                {name}
              </button>
              <p
                className="truncate text-xs text-muted-foreground"
                title={`${formatArtifactUpdatedAt(updatedAt, t, intlLocale)} · ${formatArtifactExpiry(expiresAt, t, intlLocale)}`}
              >
                {facts}
              </p>
              <p className="truncate text-xs text-muted-foreground" title={fileName ?? undefined}>
                {fileName ?? formatBytesOneDecimal(byteSize)}
              </p>
            </div>
            <ArtifactActionsButton actions={actions} deleting={deleting} />
          </div>
        </div>
      </ContextMenuTrigger>
      <ArtifactContextMenuContent actions={actions} />
    </ContextMenu>
  )
}
