import React, { useEffect, useId, useState } from 'react'
import { RailPage, RailPageBody } from '@/components/rail-page/RailPage'
import { RailPageHeader } from '@/components/rail-page/RailPageHeader'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useTranslate } from '@/i18n/use-translate'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { appStoreActions } from '@/store/actions'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { KbStatus } from '../../../../shared/octotek/knowledge'
import type { KbScope } from '../../../../shared/octotek/knowledge-bridge'
import { readItemLayout } from '@/components/item-grid/use-item-layout'
import { KnowledgeNotAvailable, KnowledgeSignedOut, KnowledgeSkeleton } from './KnowledgeStates'
import { KnowledgeWorkspace, type KnowledgeWorkspaceStart } from './KnowledgeWorkspace'
import { useKnowledgeRevealRequest } from './preview/knowledge-preview-state'
import { refreshKnowledgeStatus, useKnowledgeStatus } from './use-knowledge-status'

/** Esc leaves the page, unless a field, menu or dialog has a use for it first. */
function useEscapeClosesPage(): void {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'Escape' || event.defaultPrevented || isImeOwnedKeyboardEvent(event)) {
        return
      }
      const target = event.target
      if (!(target instanceof HTMLElement)) {
        return
      }
      if (document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')) {
        return
      }
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target.isContentEditable
      ) {
        event.preventDefault()
        target.blur()
        return
      }
      event.preventDefault()
      appStoreActions.closeKnowledgePage()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
}

export default function KnowledgePage({
  start,
  startScope = 'organization'
}: {
  start?: KnowledgeWorkspaceStart
  startScope?: KbScope
}): React.JSX.Element {
  const t = useTranslate()
  const status = useKnowledgeStatus()
  const signedIn = useAppStoreKey('orcaProfileAuthStatus', (auth) => auth?.state === 'connected')
  const [scope, setScope] = useState<KbScope>(startScope)
  const reveal = useKnowledgeRevealRequest()
  if (reveal && reveal.scope !== scope) {
    setScope(reveal.scope)
  }
  const pageId = useId()
  useEscapeClosesPage()

  const title = t('octotek.knowledge.title', 'Knowledge')
  const myLibrary = t('octotek.knowledge.myLibrary', 'My library')
  const gate =
    status === null ? (
      signedIn ? (
        <KnowledgeSkeleton layout={readItemLayout('knowledge')} />
      ) : (
        <KnowledgeSignedOut />
      )
    ) : !status.signedIn ? (
      <KnowledgeSignedOut />
    ) : !status.available ? (
      <KnowledgeNotAvailable onRetry={refreshKnowledgeStatus} />
    ) : null

  if (gate || !status) {
    return (
      <RailPage as="main" id={pageId} tabIndex={-1} className="outline-none">
        <RailPageHeader
          title={title}
          close={{
            label: t('octotek.knowledge.close', 'Close Knowledge'),
            tooltip: t('octotek.knowledge.closeTooltip', 'Close'),
            onClose: appStoreActions.closeKnowledgePage
          }}
        />
        <RailPageBody>{gate}</RailPageBody>
      </RailPage>
    )
  }

  // Outside an organization there is one library, the person's own.
  const active: KbScope = status.personal ? 'organization' : scope
  const shown: KbStatus =
    active === 'private' ? { ...status, personal: true, orgName: null, role: 'owner' } : status
  const scopeSwitch = status.personal ? (
    <span className="truncate text-xs text-muted-foreground">{myLibrary}</span>
  ) : (
    <ToggleGroup
      type="single"
      variant="segmented-pill"
      size="xs"
      value={active}
      aria-label={t('octotek.knowledge.libraryLabel', 'Library')}
      className="min-w-0"
      onValueChange={(value) => {
        if (value === 'organization' || value === 'private') {
          setScope(value)
        }
      }}
    >
      <ToggleGroupItem value="organization" className="min-w-0 max-w-56">
        <span className="truncate">{status.orgName}</span>
      </ToggleGroupItem>
      <ToggleGroupItem value="private">{myLibrary}</ToggleGroupItem>
    </ToggleGroup>
  )

  return (
    <RailPage as="main" id={pageId} tabIndex={-1} className="outline-none">
      <KnowledgeWorkspace
        // Another organization or library starts clean: its own path, search and uploads.
        key={`${active}:${status.orgId ?? ''}`}
        scope={active}
        status={shown}
        scopeSwitch={scopeSwitch}
        start={start}
        reveal={reveal?.itemId ?? null}
      />
    </RailPage>
  )
}
