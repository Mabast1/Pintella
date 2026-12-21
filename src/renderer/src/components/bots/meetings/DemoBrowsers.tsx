// The browsers on this account a colleague can present from in calls, which one goes first, and
// connecting another. Pintella™'s own browser presents by default while the app is open.
import { useEffect, useState } from 'react'
import { AppWindow, Check, Globe, Import, Loader2, X } from 'lucide-react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { BrowserDataImportDialog } from '@/components/browser-pane/import/BrowserDataImportDialog'
import type { AppDemoBrowser, ConnectedBrowser } from '../../../../../shared/octotek/meeting-demos'
import { demoErrorText } from './StageControls'

export function BrowserList({
  browsers,
  onChanged
}: {
  browsers: ConnectedBrowser[] | null
  onChanged: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [busy, setBusy] = useState(false)
  const [appBrowser, setAppBrowser] = useState<AppDemoBrowser | null>(null)
  const [importing, setImporting] = useState(false)
  useEffect(() => {
    void window.api.orcaProfiles.appMeetingBrowser().then((answer) => {
      if (answer.ok) {
        setAppBrowser(answer.value)
      }
    })
  }, [])
  const fail = (error: string) => toast.error(demoErrorText(error, t))
  const connect = () => {
    setBusy(true)
    void window.api.orcaProfiles
      .connectMeetingBrowser()
      .then((answer) => {
        setBusy(false)
        if (answer.ok) {
          toast.success(
            t(
              'bots.meetings.demos.connecting',
              'Finish in your browser. It connects once the Pintella™ demos extension is added.'
            )
          )
        } else {
          fail(answer.error)
        }
      })
      .catch(() => setBusy(false))
  }
  const remove = (device: string) => {
    void window.api.orcaProfiles.removeMeetingBrowser(device).then((answer) => {
      if (answer.ok) {
        onChanged()
        void window.api.orcaProfiles.appMeetingBrowser().then((next) => {
          if (next.ok) {
            setAppBrowser(next.value)
          }
        })
      } else {
        fail(answer.error)
      }
    })
  }
  const prefer = (browser: ConnectedBrowser) => {
    void window.api.orcaProfiles
      .preferMeetingBrowser(browser.preferred ? null : browser.device)
      .then((answer) => (answer.ok ? onChanged() : fail(answer.error)))
  }
  const turnOnApp = () => {
    void window.api.orcaProfiles.appMeetingBrowser(true).then((answer) => {
      if (answer.ok) {
        setAppBrowser(answer.value)
        // It connects within a moment; the list shows it once it has.
        setTimeout(onChanged, 2500)
      } else {
        fail(answer.error)
      }
    })
  }
  const hasHere = !!browsers?.some((browser) => browser.here)
  return (
    <div className="flex flex-col gap-1 rounded-md bg-muted/40 px-2.5 py-2">
      {browsers?.length ? (
        browsers.map((browser) => {
          const Icon = browser.app ? AppWindow : Globe
          return (
            <div key={browser.device} className="flex items-center gap-2">
              <Icon className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate text-xs">{browser.name}</span>
              <span
                role="img"
                aria-label={
                  browser.online
                    ? t('bots.meetings.demos.online', 'Ready')
                    : t('bots.meetings.demos.offline', 'Closed')
                }
                title={
                  browser.online
                    ? t('bots.meetings.demos.online', 'Ready')
                    : t('bots.meetings.demos.offline', 'Closed')
                }
                className={`size-1.5 shrink-0 rounded-full ${browser.online ? 'bg-status-success' : 'bg-muted-foreground/40'}`}
              />
              <Button
                variant={browser.preferred ? 'secondary' : 'ghost'}
                size="xs"
                className={browser.preferred ? undefined : 'text-muted-foreground'}
                aria-pressed={!!browser.preferred}
                onClick={() => prefer(browser)}
              >
                {browser.preferred ? <Check /> : null}
                {browser.preferred
                  ? t('bots.meetings.demos.preferred', 'Goes first')
                  : t('bots.meetings.demos.prefer', 'Use first')}
              </Button>
              <Button
                variant="ghost"
                size="xs"
                aria-label={t('bots.meetings.demos.removeBrowser', 'Disconnect this browser')}
                onClick={() => remove(browser.device)}
              >
                <X />
              </Button>
            </div>
          )
        })
      ) : (
        <p className="text-xs text-muted-foreground">
          {t(
            'bots.meetings.demos.noBrowser',
            'No browser connected. Colleagues can still show slides, code and diagrams.'
          )}
        </p>
      )}
      <p className="text-2xs text-muted-foreground">
        {t(
          'bots.meetings.demos.order',
          'Demos open in the browser that goes first when it is open, else in Pintella™’s own browser, else in the one connected last.'
        )}
      </p>
      <div className="flex flex-wrap gap-1.5">
        <Button variant="outline" size="xs" disabled={busy} onClick={connect}>
          {busy ? <Loader2 className="animate-spin" /> : <Globe />}
          {t('bots.meetings.demos.connect', 'Connect a browser')}
        </Button>
        {appBrowser && !appBrowser.on && !hasHere ? (
          <Button variant="outline" size="xs" onClick={turnOnApp}>
            <AppWindow />
            {t('bots.meetings.demos.useApp', 'Present from Pintella™’s browser')}
          </Button>
        ) : null}
        {appBrowser?.on ? (
          <Button variant="ghost" size="xs" onClick={() => setImporting(true)}>
            <Import />
            {t('bots.meetings.demos.importSignIns', 'Import sign-ins from another browser')}
          </Button>
        ) : null}
      </div>
      {appBrowser ? (
        <BrowserDataImportDialog
          open={importing}
          onOpenChange={setImporting}
          profileId={appBrowser.profileId}
        />
      ) : null}
    </div>
  )
}
