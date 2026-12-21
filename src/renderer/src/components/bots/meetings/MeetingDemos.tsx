// Live demos a colleague can give in calls: the browsers on this account it can present from, and
// the demos its owner prepared (where to start, which sites it may open, what to cover).
import { useCallback, useEffect, useState } from 'react'
import { Loader2, Pencil, Plus, Presentation } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import type { Bot } from '../../../../../shared/bot-types'
import {
  demoPlanId,
  planToInput,
  type ConnectedBrowser,
  type DemoPlan,
  type DemoPlanInput
} from '../../../../../shared/octotek/meeting-demos'
import { MeetingSectionLabel } from './MeetingRow'
import { demoErrorText } from './StageControls'
import { BrowserList } from './DemoBrowsers'

const EMPTY_PLAN: DemoPlanInput = {
  title: '',
  summary: '',
  url: '',
  allow: [],
  opening: { title: '', subtitle: '' },
  talkingPoints: ''
}

export function MeetingDemos({
  bot,
  onRehearse
}: {
  bot: Bot
  onRehearse: (plan: DemoPlan) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [browsers, setBrowsers] = useState<ConnectedBrowser[] | null>(null)
  const [plans, setPlans] = useState<DemoPlan[] | null>(null)
  const [editing, setEditing] = useState<{ id: string | null; input: DemoPlanInput } | null>(null)

  const loadBrowsers = useCallback(
    () =>
      void window.api.orcaProfiles
        .meetingBrowsers()
        .then((answer) => setBrowsers(answer.ok ? answer.value : []))
        .catch(() => setBrowsers([])),
    []
  )
  useEffect(() => {
    loadBrowsers()
    void window.api.orcaProfiles
      .demoPlans(bot.id)
      .then((answer) => setPlans(answer.ok ? answer.value : []))
      .catch(() => setPlans([]))
    // The browser is paired in another app; look again when the owner comes back.
    window.addEventListener('focus', loadBrowsers)
    return () => window.removeEventListener('focus', loadBrowsers)
  }, [bot.id, loadBrowsers])

  if (editing) {
    return (
      <DemoEditor
        bot={bot}
        id={editing.id}
        taken={(plans ?? []).map((plan) => plan.id)}
        initial={editing.input}
        onDone={(saved, removedId) => {
          setEditing(null)
          setPlans((current) => {
            const rest = (current ?? []).filter(
              (plan) => plan.id !== saved?.id && plan.id !== removedId
            )
            return saved ? [saved, ...rest] : rest
          })
        }}
      />
    )
  }

  return (
    <section className="flex flex-col gap-2">
      <MeetingSectionLabel>{t('bots.meetings.demos.title', 'Live demos')}</MeetingSectionLabel>
      <p className="text-xs text-muted-foreground">
        {t(
          'bots.meetings.demos.help',
          '{{name}} can share its screen in a call and walk people through things, in Pintella™’s own browser, a browser you connect, or slides it makes on the spot.',
          { name: bot.name }
        )}
      </p>
      <BrowserList browsers={browsers} onChanged={loadBrowsers} />
      <div className="flex flex-col gap-1">
        {plans === null ? (
          <Loader2 className="size-4 animate-spin text-muted-foreground" />
        ) : (
          plans.map((plan) => (
            <div
              key={plan.id}
              className="group flex items-start gap-2 rounded-md border border-border px-2.5 py-2"
            >
              <Presentation className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-medium">{plan.title}</p>
                {plan.summary ? (
                  <p className="line-clamp-2 text-xs text-muted-foreground">{plan.summary}</p>
                ) : null}
              </div>
              <div className="flex shrink-0 gap-0.5">
                <Button
                  variant="ghost"
                  size="xs"
                  aria-label={t('bots.meetings.demos.edit', 'Edit demo')}
                  onClick={() => setEditing({ id: plan.id, input: planToInput(plan) })}
                >
                  <Pencil />
                </Button>
                <Button variant="outline" size="xs" onClick={() => onRehearse(plan)}>
                  {t('bots.meetings.demos.rehearse', 'Rehearse')}
                </Button>
              </div>
            </div>
          ))
        )}
        <Button
          variant="ghost"
          size="xs"
          className="self-start"
          onClick={() => setEditing({ id: null, input: EMPTY_PLAN })}
        >
          <Plus />
          {t('bots.meetings.demos.add', 'Prepare a demo')}
        </Button>
      </div>
    </section>
  )
}

function freshPlanId(base: string, taken: string[]): string {
  let candidate = base
  for (let n = 2; taken.includes(candidate); n += 1) {
    candidate = `${base.slice(0, 36)}-${n}`
  }
  return candidate
}

function sitesText(allow: string[]): string {
  return allow.join(', ')
}

function sitesList(text: string): string[] {
  return text
    .split(/[\s,]+/)
    .map((site) => site.trim())
    .filter(Boolean)
    .slice(0, 12)
}

function DemoEditor({
  bot,
  id,
  taken,
  initial,
  onDone
}: {
  bot: Bot
  id: string | null
  taken: string[]
  initial: DemoPlanInput
  onDone: (saved: DemoPlan | null, removedId?: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [input, setInput] = useState(initial)
  const [sites, setSites] = useState(sitesText(initial.allow))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (patch: Partial<DemoPlanInput>) => setInput((current) => ({ ...current, ...patch }))

  const save = () => {
    if (busy) {
      return
    }
    setBusy(true)
    setError(null)
    const planId = id ?? freshPlanId(demoPlanId(input.title), taken)
    void window.api.orcaProfiles
      .saveDemoPlan(bot.id, planId, { ...input, allow: sitesList(sites) })
      .then((answer) => {
        setBusy(false)
        if (answer.ok) {
          onDone(answer.value)
        } else {
          setError(demoErrorText(answer.error, t))
        }
      })
      .catch(() => setBusy(false))
  }
  const remove = () => {
    if (!id) {
      return
    }
    setBusy(true)
    void window.api.orcaProfiles.removeDemoPlan(bot.id, id).then((answer) => {
      setBusy(false)
      if (answer.ok) {
        onDone(null, id)
      } else {
        setError(demoErrorText(answer.error, t))
      }
    })
  }

  return (
    <section className="flex flex-col gap-3">
      <MeetingSectionLabel>
        {id
          ? t('bots.meetings.demos.editTitle', 'Edit demo')
          : t('bots.meetings.demos.newTitle', 'Prepare a demo')}
      </MeetingSectionLabel>
      <Field label={t('bots.meetings.demos.field.title', 'Name')}>
        <Input
          value={input.title}
          onChange={(event) => set({ title: event.target.value })}
          placeholder={t('bots.meetings.demos.field.titleHint', 'Product tour')}
          className="h-8"
          maxLength={80}
        />
      </Field>
      <Field
        label={t('bots.meetings.demos.field.summary', 'When to give it')}
        hint={t(
          'bots.meetings.demos.field.summaryHelp',
          '{{name}} offers this demo when a call turns to it.',
          { name: bot.name }
        )}
      >
        <Input
          value={input.summary}
          onChange={(event) => set({ summary: event.target.value })}
          placeholder={t(
            'bots.meetings.demos.field.summaryHint',
            'When someone asks how the dashboard works'
          )}
          className="h-8"
          maxLength={240}
        />
      </Field>
      <Field label={t('bots.meetings.demos.field.url', 'Start at')}>
        <Input
          value={input.url}
          onChange={(event) => set({ url: event.target.value })}
          placeholder={t('bots.meetings.demos.field.urlHint', 'https://')}
          variant="code"
          className="h-8"
          spellCheck={false}
        />
      </Field>
      <Field
        label={t('bots.meetings.demos.field.allow', 'Other sites it may open')}
        hint={t(
          'bots.meetings.demos.field.allowHelp',
          'It stays on the start site and these. Links anywhere else do nothing.'
        )}
      >
        <Input
          value={sites}
          onChange={(event) => setSites(event.target.value)}
          placeholder={t(
            'bots.meetings.demos.field.allowHint',
            'docs.example.com, help.example.com'
          )}
          variant="code"
          className="h-8"
          spellCheck={false}
        />
      </Field>
      <Field label={t('bots.meetings.demos.field.opening', 'Opening slide (optional)')}>
        <div className="flex flex-col gap-1.5">
          <Input
            value={input.opening.title}
            onChange={(event) => set({ opening: { ...input.opening, title: event.target.value } })}
            placeholder={t('bots.meetings.demos.field.openingTitle', 'Title')}
            className="h-8"
            maxLength={80}
          />
          <Input
            value={input.opening.subtitle}
            onChange={(event) =>
              set({ opening: { ...input.opening, subtitle: event.target.value } })
            }
            placeholder={t('bots.meetings.demos.field.openingLine', 'One line under it')}
            className="h-8"
            maxLength={140}
          />
        </div>
      </Field>
      <Field
        label={t('bots.meetings.demos.field.points', 'What to cover')}
        hint={t(
          'bots.meetings.demos.field.pointsHelp',
          'The steps, what matters most, and anything to stay away from.'
        )}
      >
        <Textarea
          value={input.talkingPoints}
          onChange={(event) => set({ talkingPoints: event.target.value })}
          rows={5}
          maxLength={4000}
        />
      </Field>
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
      <div className="flex items-center gap-1.5">
        <Button size="xs" disabled={busy || !input.title.trim()} onClick={save}>
          {busy ? <Loader2 className="animate-spin" /> : null}
          {t('bots.meetings.demos.save', 'Save demo')}
        </Button>
        <Button variant="ghost" size="xs" disabled={busy} onClick={() => onDone(null)}>
          {t('bots.meetings.demos.cancel', 'Cancel')}
        </Button>
        {id ? (
          <Button
            variant="ghost-destructive"
            size="xs"
            className="ml-auto"
            disabled={busy}
            onClick={remove}
          >
            {t('bots.meetings.demos.remove', 'Remove')}
          </Button>
        ) : null}
      </div>
    </section>
  )
}

function Field({
  label,
  hint,
  children
}: {
  label: string
  hint?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs">{label}</span>
      {children}
      {hint ? <span className="text-2xs text-muted-foreground">{hint}</span> : null}
    </label>
  )
}
