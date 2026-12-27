// Pintella: a colleague's Meetings tab, split into Calls (join by link, invites waiting for an OK,
// the live call, upcoming and past calls with notes and transcripts), Demos (live demos and
// rehearsals) and Settings (invite address, voice, data). The Calls tab flags a live call and
// invites waiting, so nothing urgent hides behind another tab.
import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, CalendarPlus, Loader2, Search, Video } from 'lucide-react'
import { toast } from 'sonner'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { Bot } from '../../../../../shared/bot-types'
import {
  isLiveMeeting,
  isPastMeeting,
  type ColleagueMeetingsStatus,
  type MeetingSummary
} from '../../../../../shared/octotek/meetings'
import { useBotForWorkspace } from '../../../lib/bots/workspaces/bot-workspace'
import { drawBotIconForMeetings } from '../connectors/use-bot-slack-icons'
import { MeetingRow, MeetingSectionLabel } from './MeetingRow'
import { LiveMeetingCard } from './LiveMeetingCard'
import { MeetingDetailView } from './MeetingDetailView'
import { MeetingVoiceSettings } from './MeetingVoiceSettings'
import { MeetingDataControls } from './MeetingDataControls'
import { MeetingDemos } from './MeetingDemos'
import { DemoRehearsal } from './DemoRehearsal'
import { ApprovalCard, InviteAddress, InviteAddressLine } from './MeetingInvites'
import { joinErrorText, unavailableText } from './meeting-errors'
import type { DemoPlan } from '../../../../../shared/octotek/meeting-demos'
import { useColleagueMeetings } from './use-colleague-meetings'

type AvailableStatus = Extract<ColleagueMeetingsStatus, { available: true }>
type View = 'calls' | 'demos' | 'settings'

const PAST_SEARCH_FROM = 6

function isView(value: string): value is View {
  return value === 'calls' || value === 'demos' || value === 'settings'
}

export default function BotMeetingsPanel(): React.JSX.Element | null {
  const workspaceId = useAppStoreKey('activeWorktreeId')
  const bot = useBotForWorkspace(workspaceId)
  return bot ? <BotMeetingsBody key={bot.id} bot={bot} /> : null
}

function BotMeetingsBody({ bot }: { bot: Bot }): React.JSX.Element {
  const t = useTranslate()
  const meetings = useColleagueMeetings(bot.id)
  const [openId, setOpenId] = useState<string | null>(null)
  const [rehearsing, setRehearsing] = useState<DemoPlan | null>(null)
  const [view, setView] = useState<View>('calls')
  const { reload } = meetings
  // Its call tile shows its picture: drawn here if no connector drew it yet, then sent on by a reload.
  useEffect(() => drawBotIconForMeetings(bot, () => void reload()), [bot, reload])
  const status = meetings.status

  if (status === null) {
    return (
      <div className="flex flex-1 items-center justify-center py-8 text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
      </div>
    )
  }
  if (!status.available) {
    return (
      <div className="flex flex-col items-start gap-2 px-4 py-6 text-xs text-muted-foreground">
        <p>{unavailableText(status.reason, t)}</p>
        {status.reason === 'offline' || status.reason === 'unavailable' ? (
          <Button variant="outline" size="xs" onClick={() => void meetings.reload()}>
            {t('bots.meetings.retry', 'Try again')}
          </Button>
        ) : null}
      </div>
    )
  }
  if (rehearsing) {
    return <DemoRehearsal bot={bot} plan={rehearsing} onBack={() => setRehearsing(null)} />
  }
  const open = openId ? status.meetings.find((entry) => entry.id === openId) : undefined
  if (open) {
    return (
      <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col overflow-y-auto px-3 py-3">
        <Button
          variant="ghost"
          size="xs"
          className="mb-2 self-start"
          onClick={() => setOpenId(null)}
        >
          <ArrowLeft />
          {t('bots.meetings.back', 'All meetings')}
        </Button>
        <MeetingDetailView
          key={open.id}
          bot={bot}
          meeting={open}
          onRemoved={() => {
            meetings.dropMeeting(open.id)
            setOpenId(null)
          }}
        />
      </div>
    )
  }

  const needsYou = status.meetings.filter((entry) => entry.state === 'needs_approval')
  const liveNow = status.meetings.filter((entry) => isLiveMeeting(entry.state))
  const upcoming = status.meetings
    .filter((entry) => entry.state === 'scheduled')
    .sort((a, b) => a.start - b.start)
  const past = status.meetings
    .filter((entry) => isPastMeeting(entry.state))
    .sort((a, b) => b.start - a.start)

  return (
    <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="sticky top-0 z-10 bg-sidebar px-3 pt-3 pb-2">
        <Tabs
          value={view}
          onValueChange={(value) => {
            if (isView(value)) {
              setView(value)
            }
          }}
        >
          <TabsList size="segmented" className="w-full">
            <TabsTrigger value="calls">
              {t('bots.meetings.view.calls', 'Calls')}
              {liveNow.length > 0 ? (
                <span
                  aria-label={t('bots.meetings.liveNow', 'Live now')}
                  className="size-1.5 rounded-full bg-[var(--octotek-pink)] motion-safe:animate-pulse"
                />
              ) : null}
              {needsYou.length > 0 ? (
                <span
                  aria-label={t('bots.meetings.needsYouBadge', '{{count}} need your OK', {
                    count: needsYou.length
                  })}
                  className="rounded-full bg-[var(--octotek-pink)] px-1.5 text-3xs leading-4 font-semibold text-white"
                >
                  {needsYou.length}
                </span>
              ) : null}
            </TabsTrigger>
            <TabsTrigger value="demos">{t('bots.meetings.view.demos', 'Demos')}</TabsTrigger>
            <TabsTrigger value="settings">
              {t('bots.meetings.view.settings', 'Settings')}
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>
      <div className="flex flex-col gap-4 px-3 pt-2 pb-3">
        {view === 'calls' ? (
          <>
            <section className="flex flex-col gap-2">
              <JoinByLink bot={bot} onJoined={meetings.replaceMeeting} />
              <InviteAddressLine status={status} />
            </section>
            {needsYou.length > 0 ? (
              <section className="flex flex-col gap-1.5">
                <MeetingSectionLabel>
                  {t('bots.meetings.needsYou', 'Needs your OK')}
                </MeetingSectionLabel>
                {needsYou.map((meeting) => (
                  <ApprovalCard
                    key={meeting.id}
                    meeting={meeting}
                    onChanged={meetings.replaceMeeting}
                  />
                ))}
              </section>
            ) : null}
            {liveNow.length > 0 ? (
              <section className="flex flex-col gap-1.5">
                <MeetingSectionLabel>{t('bots.meetings.liveNow', 'Live now')}</MeetingSectionLabel>
                {liveNow.map((meeting) => (
                  <LiveMeetingCard
                    key={meeting.id}
                    bot={bot}
                    meeting={meeting}
                    live={meetings.live[meeting.id]}
                    onChanged={meetings.replaceMeeting}
                  />
                ))}
              </section>
            ) : null}
            <CallsView
              bot={bot}
              status={status}
              upcoming={upcoming}
              past={past}
              onOpen={setOpenId}
            />
          </>
        ) : null}
        {view === 'demos' ? <MeetingDemos bot={bot} onRehearse={setRehearsing} /> : null}
        {view === 'settings' ? (
          <>
            <InviteAddress bot={bot} status={status} onStatus={meetings.setStatus} />
            <Separator />
            <MeetingVoiceSettings bot={bot} status={status} onStatus={meetings.setStatus} />
            <Separator />
            <MeetingDataControls onRemoved={() => void meetings.reload()} />
          </>
        ) : null}
      </div>
    </div>
  )
}

function CallsView({
  bot,
  status,
  upcoming,
  past,
  onOpen
}: {
  bot: Bot
  status: AvailableStatus
  upcoming: MeetingSummary[]
  past: MeetingSummary[]
  onOpen: (id: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [query, setQuery] = useState('')
  const shownPast = useMemo(() => {
    const words = query.trim().toLowerCase()
    if (!words) {
      return past
    }
    return past.filter((entry) =>
      [entry.title, ...entry.people].some((text) => text.toLowerCase().includes(words))
    )
  }, [past, query])

  if (upcoming.length === 0 && past.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border px-4 py-6 text-center">
        <span className="flex size-9 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--octotek-pink)_14%,transparent)] text-[var(--octotek-pink)]">
          <CalendarPlus className="size-4" />
        </span>
        <p className="text-[13px] font-medium">{t('bots.meetings.emptyTitle', 'No calls yet')}</p>
        <p className="text-xs text-muted-foreground">
          {t(
            'bots.meetings.emptyHelp',
            'Paste a meeting link above, or add {{address}} to a calendar invite. Notes and transcripts from every call {{name}} joins land here.',
            { address: status.address, name: bot.name }
          )}
        </p>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-col gap-0.5">
        <MeetingSectionLabel>{t('bots.meetings.comingUp', 'Coming up')}</MeetingSectionLabel>
        {upcoming.length === 0 ? (
          <p className="px-0.5 py-1 text-xs text-muted-foreground">
            {t('bots.meetings.noUpcoming', 'Nothing scheduled.')}
          </p>
        ) : (
          upcoming.map((meeting) => (
            <MeetingRow
              key={meeting.id}
              bot={bot}
              meeting={meeting}
              onOpen={() => onOpen(meeting.id)}
            />
          ))
        )}
      </section>
      <section className="flex flex-col gap-0.5">
        <MeetingSectionLabel>{t('bots.meetings.pastCalls', 'Past calls')}</MeetingSectionLabel>
        {past.length >= PAST_SEARCH_FROM ? (
          <div className="relative my-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('bots.meetings.searchPast', 'Search past calls')}
              aria-label={t('bots.meetings.searchPast', 'Search past calls')}
              density="compact"
              inset="leadingIcon"
            />
          </div>
        ) : null}
        {past.length === 0 ? (
          <p className="px-0.5 py-1 text-xs text-muted-foreground">
            {t('bots.meetings.none', 'Notes from calls {{name}} joins show up here.', {
              name: bot.name
            })}
          </p>
        ) : shownPast.length === 0 ? (
          <p className="px-0.5 py-1 text-xs text-muted-foreground">
            {t('bots.meetings.noMatch', 'No past calls match.')}
          </p>
        ) : (
          shownPast.map((meeting) => (
            <MeetingRow
              key={meeting.id}
              bot={bot}
              meeting={meeting}
              onOpen={() => onOpen(meeting.id)}
            />
          ))
        )}
      </section>
    </div>
  )
}

function JoinByLink({
  bot,
  onJoined
}: {
  bot: Bot
  onJoined: (meeting: MeetingSummary) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = () => {
    const link = url.trim()
    if (!link || busy) {
      return
    }
    setBusy(true)
    setError(null)
    void window.api.orcaProfiles
      .joinMeeting({ botIds: [bot.id], url: link })
      .then((answer) => {
        setBusy(false)
        if (answer.ok) {
          setUrl('')
          onJoined(answer.value)
          toast.success(
            t('bots.meetings.joining', '{{name}} is joining the call.', {
              name: bot.name
            })
          )
        } else {
          setError(joinErrorText(answer.error, t))
        }
      })
      .catch(() => {
        setBusy(false)
        setError(joinErrorText('failed', t))
      })
  }
  return (
    <div className="flex flex-col gap-2">
      <MeetingSectionLabel>
        {t('bots.meetings.bring', 'Bring {{name}} to a call', {
          name: bot.name
        })}
      </MeetingSectionLabel>
      <form
        className="flex items-center gap-1.5"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <Input
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          placeholder={t('bots.meetings.linkPlaceholder', 'Paste a meeting link')}
          aria-label={t('bots.meetings.linkLabel', 'Meeting link')}
          aria-invalid={error ? true : undefined}
          className="h-8 min-w-0 flex-1"
          spellCheck={false}
        />
        <Button type="submit" size="sm" className="h-8 w-[76px]" disabled={!url.trim() || busy}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Video />}
          {busy ? null : t('bots.meetings.join', 'Join')}
        </Button>
      </form>
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </div>
  )
}
