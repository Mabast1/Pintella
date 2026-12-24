// OctoTEK: one shared copy of the workspace status for Settings, the sidebar pill and the account menu.
import { useEffect, useSyncExternalStore } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { OctotekWorkspacesStatus } from '../../../../shared/octotek/workspaces'

let current: OctotekWorkspacesStatus | null = null
let stopPush: (() => void) | null = null
let asking: Promise<void> | null = null
let askAgain = false
let askedFor: string | null = null
const listeners = new Set<() => void>()

function publish(status: OctotekWorkspacesStatus): void {
  current = status
  for (const listener of listeners) {
    listener()
  }
}

// Absent in tests and fixtures that render the sidebar without the preload bridge.
const bridge = (): Window['api']['orcaProfiles'] | undefined =>
  typeof window === 'undefined' ? undefined : window.api?.orcaProfiles

function ask(): void {
  const api = bridge()
  if (!api?.octotekWorkspacesStatus) {
    return
  }
  if (asking) {
    // An answer already on its way may be for the account that just signed out.
    askAgain = true
    return
  }
  asking = api
    .octotekWorkspacesStatus()
    .then(publish)
    .catch((error: unknown) => console.warn('[octotek-workspaces] status failed', error))
    .finally(() => {
      asking = null
      if (askAgain) {
        askAgain = false
        ask()
      }
    })
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (!stopPush) {
    stopPush = bridge()?.onOctotekWorkspacesStatusChanged?.(publish) ?? null
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      stopPush?.()
      stopPush = null
    }
  }
}

const read = (): OctotekWorkspacesStatus | null => current

/** Runs a switcher action and shows its answer; a failure leaves the last status in place. */
export async function runOctotekWorkspacesAction(
  action: (api: Window['api']['orcaProfiles']) => Promise<OctotekWorkspacesStatus>
): Promise<void> {
  const api = bridge()
  if (!api) {
    return
  }
  try {
    publish(await action(api))
  } catch (error) {
    console.warn('[octotek-workspaces] action failed', error)
  }
}

/** The workspace status, asked for again whenever the signed-in account changes. */
export function useOctotekWorkspaces(): OctotekWorkspacesStatus | null {
  const status = useSyncExternalStore(subscribe, read, read)
  const accountKey = useAppStoreKey(
    'orcaProfileAuthStatus',
    (auth) => `${auth?.state ?? ''}:${auth?.cloud?.userId ?? ''}`
  )
  useEffect(() => {
    if (askedFor !== null && askedFor !== accountKey && current) {
      // Another account: its list is not known yet, so the last one must not stay on screen.
      current = null
      for (const listener of listeners) {
        listener()
      }
    }
    askedFor = accountKey
    ask()
  }, [accountKey])
  return status
}
