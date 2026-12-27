import React, { useState } from 'react'
import { Download, FolderOpen, SearchX } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { kbSourceLine, type KbSearchResult } from '../../../../shared/octotek/knowledge'
import { KnowledgeDriveResults } from './KnowledgeDriveResults'
import { KnowledgeItemIcon } from './KnowledgeItemIcon'
import { KnowledgeLoadError, KnowledgeMessage, KnowledgeSkeleton } from './KnowledgeStates'
import type { KbSearchState } from './use-knowledge-search'

// About three lines of passage; shorter ones need no "Show more".
const LONG_PASSAGE = 260

function ResultButton({
  label,
  hint,
  onClick,
  children
}: {
  label: string
  hint: string
  onClick: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-toolbar"
          className="-ms-2 shrink-0"
          aria-label={label}
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {hint}
      </TooltipContent>
    </Tooltip>
  )
}

function Result({
  result,
  onOpen,
  onReveal,
  onDownload
}: {
  result: KbSearchResult
  onOpen: (result: KbSearchResult) => void
  onReveal: (result: KbSearchResult) => void
  onDownload: (result: KbSearchResult) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const long = result.content.length > LONG_PASSAGE
  const passageId = React.useId()
  return (
    <li className="group/result flex gap-3 border-b border-border/50 px-(--rail-page-gutter) py-3 last:border-b-0">
      <KnowledgeItemIcon item={{ kind: 'file', name: result.title }} className="mt-0.5" />
      <div className="min-w-0 flex-1">
        <button
          type="button"
          className="max-w-full truncate rounded-sm text-left text-sm font-medium outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
          onClick={() => onOpen(result)}
        >
          {result.title}
        </button>
        <p className="truncate text-xs text-muted-foreground" title={kbSourceLine(result)}>
          {kbSourceLine(result)}
        </p>
        <p
          id={passageId}
          className={cn(
            'mt-1.5 text-[13px] leading-5 whitespace-pre-line text-foreground/85',
            !open && 'line-clamp-3'
          )}
        >
          {result.content}
        </p>
        {long ? (
          <Button
            type="button"
            variant="link-muted"
            size="inline"
            className="mt-0.5"
            aria-expanded={open}
            aria-controls={passageId}
            onClick={() => setOpen((value) => !value)}
          >
            <span className="text-xs">
              {open
                ? t('octotek.knowledge.search.showLess', 'Show less')
                : t('octotek.knowledge.search.showMore', 'Show more')}
            </span>
          </Button>
        ) : null}
      </div>
      <ResultButton
        label={t('octotek.knowledge.showNamedInFolder', 'Show {{name}} in its folder', {
          name: result.title
        })}
        hint={t('octotek.knowledge.preview.showInFolder', 'Show in folder')}
        onClick={() => onReveal(result)}
      >
        <FolderOpen className="size-4" />
      </ResultButton>
      <ResultButton
        label={t('octotek.knowledge.downloadNamed', 'Download {{name}}', { name: result.title })}
        hint={t('octotek.knowledge.action.download', 'Download')}
        onClick={() => onDownload(result)}
      >
        <Download className="size-4" />
      </ResultButton>
    </li>
  )
}

/** Matches in Knowledge, then, when the person chose that, live ones from their Google Drive. */
export function KnowledgeSearchResults({
  withDrive,
  ...matches
}: React.ComponentProps<typeof KnowledgeMatches> & { withDrive: boolean }): React.JSX.Element {
  return withDrive ? (
    <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="shrink-0">
        <KnowledgeMatches {...matches} />
      </div>
      <KnowledgeDriveResults query={matches.search.query} />
    </div>
  ) : (
    <KnowledgeMatches {...matches} />
  )
}

function KnowledgeMatches({
  search,
  onRetry,
  onOpen,
  onReveal,
  onDownload
}: {
  search: KbSearchState
  onRetry: () => void
  onOpen: (result: KbSearchResult) => void
  onReveal: (result: KbSearchResult) => void
  onDownload: (result: KbSearchResult) => void
}): React.JSX.Element {
  const t = useTranslate()
  if (search.loading) {
    return <KnowledgeSkeleton layout="list" />
  }
  if (search.error) {
    return <KnowledgeLoadError code={search.error} onRetry={onRetry} />
  }
  const results = search.answer?.results ?? []
  if (results.length === 0) {
    return (
      <KnowledgeMessage
        role="status"
        icon={<SearchX />}
        title={t('octotek.knowledge.search.emptyTitle', 'Nothing found for "{{query}}"', {
          query: search.query
        })}
      >
        {t(
          'octotek.knowledge.search.emptyBody',
          'Try other words. Files that are still being read cannot be found yet.'
        )}
      </KnowledgeMessage>
    )
  }
  return (
    <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto">
      <p role="status" className="px-(--rail-page-gutter) pt-3 pb-1 text-xs text-muted-foreground">
        {t('octotek.knowledge.search.count', '{{count}} results, best match first', {
          count: results.length,
          defaultValue_one: '{{count}} result'
        })}
        {search.answer?.keywordsOnly
          ? ` · ${t('octotek.knowledge.search.keywordsOnly', 'Showing keyword matches only right now')}`
          : ''}
      </p>
      <ul aria-label={t('octotek.knowledge.search.resultsLabel', 'Search results')}>
        {results.map((result) => (
          <Result
            key={result.chunkId}
            result={result}
            onOpen={onOpen}
            onReveal={onReveal}
            onDownload={onDownload}
          />
        ))}
      </ul>
    </div>
  )
}
