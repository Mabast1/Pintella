// OctoTEK: one shared copy of the knowledge status, for the navigation entry and the Knowledge page.
import { useEffect, useSyncExternalStore } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { OCTOTEK_LOGIN_ACTIVE } from '../../../../shared/branding/cloud-sign-in'
import type { KbStatus } from '../../../../shared/octotek/knowledge'

let current: KbStatus | null = null
let stopPush: (() => void) | null = null
let asking = false
let askAgain = false
let askedFor: string | null = null
const listeners = new Set<() => void>()

function publish(status: KbStatus | null): void {
  current = status
  for (const listener of listeners) {
    listener()
  }
}

// Absent in tests and fixtures that render the sidebar without the preload bridge.
const bridge = (): Window['api']['orcaProfiles'] | undefined =>
  typeof window === 'undefined' ? undefined : window.api?.orcaProfiles

/** Asks the service again, e.g. after Retry or a switch to another organization. */
export function refreshKnowledgeStatus(): void {
  const api = bridge()?.octotekKnowledge
  if (!api || !OCTOTEK_LOGIN_ACTIVE) {
    return
  }
  if (asking) {
    // The answer on its way may be for the organization the person just left.
    askAgain = true
    return
  }
  asking = true
  void api
    .status('organization')
    .then(publish)
    .catch((error: unknown) => console.warn('[octotek-knowledge] status failed', error))
    .finally(() => {
      asking = false
      if (askAgain) {
        askAgain = false
        refreshKnowledgeStatus()
      }
    })
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (!stopPush) {
    stopPush = bridge()?.onOctotekWorkspacesStatusChanged?.(() => refreshKnowledgeStatus()) ?? null
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      stopPush?.()
      stopPush = null
    }
  }
}

const read = (): KbStatus | null => current

/** The status for the organization the person works in; null until the first answer arrives. */
export function useKnowledgeStatus(): KbStatus | null {
  const status = useSyncExternalStore(subscribe, read, read)
  const accountKey = useAppStoreKey(
    'orcaProfileAuthStatus',
    (auth) => `${auth?.state ?? ''}:${auth?.cloud?.userId ?? ''}`
  )
  useEffect(() => {
    if (askedFor !== null && askedFor !== accountKey && current) {
      // Another account: the last answer must not stay on screen.
      publish(null)
    }
    askedFor = accountKey
    refreshKnowledgeStatus()
  }, [accountKey])
  return status
}

/** The navigation entry shows only for a signed-in person whose service has knowledge turned on. */
export function useKnowledgeNavShown(): boolean {
  const status = useKnowledgeStatus()
  return OCTOTEK_LOGIN_ACTIVE && status?.signedIn === true && status.available
}
