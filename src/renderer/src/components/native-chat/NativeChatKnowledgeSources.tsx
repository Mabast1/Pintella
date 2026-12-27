// OctoTEK: the Knowledge documents an answer came from, as quiet chips under it.
import { useState } from 'react'
import {
  kbSourcePages,
  kbSourcePagesLabel,
  knowledgeSourcesTitle,
  type KbSourceDocument,
  type KnowledgeSourcesNote
} from '../../../../shared/octotek/knowledge-sources'
import { KnowledgeItemIcon } from '@/components/octotek-knowledge/KnowledgeItemIcon'
import { openKnowledgePreview } from '@/components/octotek-knowledge/preview/knowledge-preview-state'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card'
import { useTranslate } from '@/i18n/use-translate'

const SHOWN = 4
const CHIP =
  'inline-flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-md border border-border px-2 text-xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

function SourceDetails({
  document,
  cited
}: {
  document: KbSourceDocument
  cited: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const folder = [
    ...(document.scope === 'private'
      ? [t('components.native-chat.knowledgeSources.private', 'Private library')]
      : []),
    ...document.path
  ].join(' / ')
  // Passages under one heading and page would read as the same line again.
  const places = [
    ...new Map(
      document.passages
        .filter(({ heading, pageFrom }) => heading !== null || pageFrom !== null)
        .map((passage) => [
          JSON.stringify([passage.heading, passage.pageFrom, passage.pageTo]),
          passage
        ])
    ).values()
  ]
  const count = document.passages.length
  return (
    <div className="native-chat-appearance flex flex-col gap-2 text-xs leading-4">
      <div>
        <p className="line-clamp-3 font-medium text-foreground">{document.title}</p>
        {folder ? <p className="line-clamp-2 text-muted-foreground">{folder}</p> : null}
      </div>
      {places.length > 0 ? (
        <ul className="flex flex-col gap-1">
          {places.map((passage) => (
            <li key={passage.chunkIndex} className="flex gap-3">
              <span className="line-clamp-2 min-w-0 flex-1 text-foreground">
                {passage.heading ?? t('components.native-chat.knowledgeSources.passage', 'Passage')}
              </span>
              <span className="shrink-0 text-muted-foreground tabular-nums">
                {kbSourcePagesLabel({ title: document.title, passages: [passage] }, t)}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {count > 1 && count > places.length ? (
        <p className="text-muted-foreground">
          {t('components.native-chat.knowledgeSources.passageCount', '{{count}} passages used', {
            count
          })}
        </p>
      ) : null}
      {cited ? null : (
        <p className="text-muted-foreground">
          {t(
            'components.native-chat.knowledgeSources.notNamed',
            'A search found this document. The answer does not name it.'
          )}
        </p>
      )}
    </div>
  )
}

function SourceChip({
  document,
  note
}: {
  document: KbSourceDocument
  note: KnowledgeSourcesNote
}): React.JSX.Element {
  const t = useTranslate()
  const pages = kbSourcePagesLabel(document, t)
  const places = kbSourcePages(document.passages).length
  return (
    <HoverCard openDelay={400} closeDelay={0}>
      <HoverCardTrigger asChild>
        <button
          type="button"
          className={CHIP}
          aria-label={t('components.native-chat.knowledgeSources.open', 'Open {{name}}', {
            name: pages ? `${document.title}, ${pages}` : document.title
          })}
          onClick={() => openKnowledgePreview({ ...document, usedAt: note.usedAt })}
        >
          <KnowledgeItemIcon item={{ kind: 'file', name: document.title }} className="size-3.5" />
          <span className="max-w-60 min-w-0 truncate text-chat-foreground">{document.title}</span>
          {pages ? (
            <span className="shrink-0 text-chat-foreground-faint tabular-nums">
              {places > 2
                ? `${kbSourcePagesLabel({ ...document, passages: document.passages.filter(({ pageFrom }) => pageFrom !== null).slice(0, 1) }, t)} +${places - 1}`
                : pages}
            </span>
          ) : null}
        </button>
      </HoverCardTrigger>
      <HoverCardContent
        side="top"
        align="start"
        collisionPadding={8}
        variant="chat-row-details"
        className="pointer-events-none"
      >
        <SourceDetails document={document} cited={note.cited} />
      </HoverCardContent>
    </HoverCard>
  )
}

export function NativeChatKnowledgeSources({
  note
}: {
  note: KnowledgeSourcesNote
}): React.JSX.Element {
  const t = useTranslate()
  const [all, setAll] = useState(false)
  // One left over takes no more room than the button that would hide it.
  const cut = !all && note.documents.length > SHOWN + 1
  const shown = cut ? note.documents.slice(0, SHOWN) : note.documents
  const title = knowledgeSourcesTitle(note, t)
  return (
    <div className="flex flex-col gap-1.5 pb-3">
      <p className="text-xs text-chat-foreground-faint">{title}</p>
      <ul aria-label={title} className="flex flex-wrap items-center gap-1.5">
        {shown.map((document) => (
          <li key={`${document.orgId}:${document.itemId}`} className="flex max-w-full min-w-0">
            <SourceChip document={document} note={note} />
          </li>
        ))}
        {cut ? (
          <li className="flex">
            <button
              type="button"
              className="inline-flex h-7 items-center rounded-md px-2 text-xs text-chat-foreground-faint transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => setAll(true)}
            >
              {t('components.native-chat.knowledgeSources.more', '+{{count}} more', {
                count: note.documents.length - SHOWN
              })}
            </button>
          </li>
        ) : null}
      </ul>
    </div>
  )
}
