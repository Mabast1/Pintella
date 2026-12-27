// OctoTEK: Settings › Account › "Sync across computers": on/off switch, Sync now, and what synced.
import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { formatUiRelativeTime } from '@/i18n/relative-time-format'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import { SettingsGroup } from '../../section-layout/SettingsGroup'
import { OctotekMissingLookPlugins } from './OctotekMissingLookPlugins'
import { OctotekMissingProjects } from './OctotekMissingProjects'
import type {
  OctotekSyncPartOutcome,
  OctotekSyncStatus
} from '../../../../../../shared/octotek/octotek-sync-status'

function outcomeProblem(outcome: OctotekSyncPartOutcome | null, t: Translate): string | null {
  if (outcome === 'failed') {
    return t(
      'settings.octotekSync.failed',
      'The last try failed. Check your connection and try again.'
    )
  }
  if (outcome === 'reconnect-required') {
    return t('settings.octotekSync.reconnect', 'Your session expired. Sign in again to sync.')
  }
  if (outcome === 'signed-out') {
    return t('settings.octotekSync.signedOut', 'Sign in to sync.')
  }
  return null
}

export function octotekSyncSummary(
  status: OctotekSyncStatus,
  t: Translate,
  locale: string | undefined,
  now = Date.now()
): string {
  if (!status.enabled) {
    return t(
      'settings.octotekSync.off',
      'Off. Your settings and colleagues stay on this computer only.'
    )
  }
  if (status.running) {
    return t('settings.octotekSync.running', 'Syncing…')
  }
  const times = [status.settings.lastSyncedAt, status.colleagues.lastSyncedAt].filter(
    (value): value is number => typeof value === 'number'
  )
  if (times.length === 0) {
    return t('settings.octotekSync.never', 'Not synced yet on this computer.')
  }
  return t('settings.octotekSync.last', 'Last synced {{when}}.', {
    when: formatUiRelativeTime(Math.min(...times) - now, locale)
  })
}

async function runSyncAction(
  action: () => Promise<OctotekSyncStatus>,
  setStatus: (status: OctotekSyncStatus) => void,
  setBusy: (busy: boolean) => void
): Promise<void> {
  setBusy(true)
  try {
    setStatus(await action())
  } catch (error) {
    console.warn('[octotek-sync] action failed', error)
  } finally {
    setBusy(false)
  }
}

export function OctotekSyncSection(): React.JSX.Element | null {
  const t = useTranslate()
  const locale = useIntlLocale()
  const [status, setStatus] = useState<OctotekSyncStatus | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    const api = window.api.orcaProfiles
    void api.octotekSyncStatus().then((next) => {
      if (live) {
        setStatus(next)
      }
    })
    const stop = api.onOctotekSyncStatusChanged((next) => setStatus(next))
    return () => {
      live = false
      stop()
    }
  }, [])

  if (!status?.available) {
    return null
  }

  const run = (action: () => Promise<OctotekSyncStatus>): Promise<void> =>
    runSyncAction(action, setStatus, setBusy)

  const problems = [
    outcomeProblem(status.settings.outcome, t),
    outcomeProblem(status.colleagues.outcome, t)
  ].filter((line, index, all): line is string => line !== null && all.indexOf(line) === index)
  const title = t('settings.octotekSync.title', 'Sync across computers')

  return (
    <SettingsGroup
      title={title}
      description={t(
        'settings.octotekSync.description',
        'Your settings, colleagues and projects follow you to any computer where you sign in with this account.'
      )}
      action={
        <Switch
          checked={status.enabled}
          disabled={busy}
          onCheckedChange={(checked) =>
            void run(() => window.api.orcaProfiles.octotekSyncSetEnabled(checked))
          }
          aria-label={title}
        />
      }
    >
      <div className="space-y-3 py-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1 space-y-1 text-xs text-muted-foreground">
            <p>{octotekSyncSummary(status, t, locale)}</p>
            {status.enabled ? (
              <p>
                {t(
                  'settings.octotekSync.counts',
                  '{{colleagues}} colleagues, {{projects}} projects and {{keys}} kinds of setting sync.',
                  {
                    colleagues: status.colleagues.count,
                    projects: status.projects.count,
                    keys: status.settings.keys
                  }
                )}
              </p>
            ) : null}
          </div>
          {status.enabled ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy || status.running}
              onClick={() => void run(() => window.api.orcaProfiles.octotekSyncNow())}
            >
              <RefreshCw className={status.running ? 'size-3.5 animate-spin' : 'size-3.5'} />
              {t('settings.octotekSync.syncNow', 'Sync now')}
            </Button>
          ) : null}
        </div>
        {status.enabled &&
        (problems.length > 0 ||
          status.colleagues.blocked ||
          status.colleagues.problems.length > 0) ? (
          <ul className="space-y-1 text-xs text-destructive">
            {problems.map((line) => (
              <li key={line}>{line}</li>
            ))}
            {status.colleagues.blocked ? <li>{status.colleagues.blocked}</li> : null}
            {status.colleagues.problems.map((problem) => (
              <li key={problem.name}>
                {t('settings.octotekSync.colleagueProblem', '{{name}} didn’t sync: {{message}}', {
                  name: problem.name,
                  message: problem.message
                })}
              </li>
            ))}
          </ul>
        ) : null}
        {status.enabled ? (
          <OctotekMissingProjects missing={status.projects.missing} onStatus={setStatus} />
        ) : null}
        {status.enabled ? <OctotekMissingLookPlugins /> : null}
      </div>
    </SettingsGroup>
  )
}
