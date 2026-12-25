// The two texts an Always on review thinks from: the project's intent, written by the owner and
// read by every bot on the project, and the bot's own expert brief, which the owner can edit.
import { useEffect, useId, useState } from 'react'
import { toast } from 'sonner'
import { useBotActivity } from '@/components/bots/work/use-bot-activity'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { callBotRpc } from '@/lib/bot-hosts'
import type { Bot } from '../../../../../shared/bot-types'
import { ALWAYS_ON_LIMITS, PROJECT_INTENT_MAX } from '../../../../../shared/bots/bot-always-on'

function EditableText({
  label,
  description,
  saved,
  max,
  rows,
  placeholder,
  save,
  unfilled,
  extra
}: {
  label: string
  description: string
  saved: string
  max: number
  rows: number
  placeholder: string
  /** Saves and answers with the text as it is now kept. */
  save: (text: string) => Promise<string>
  /** Text that is only a starting point: Save waits until it is changed. */
  unfilled?: string
  /** Buttons beside Save; each gets the setter for the typed text. */
  extra?: (typed: string, setTyped: (text: string) => void) => React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const [typed, setTyped] = useState(saved)
  const [saving, setSaving] = useState(false)
  // A review or another window changed it: show that, unless the owner is mid-edit.
  const [shown, setShown] = useState(saved)
  if (shown !== saved) {
    setShown(saved)
    if (typed === shown) {
      setTyped(saved)
    }
  }
  const changed = typed.trim() !== saved.trim() && typed.trim() !== unfilled?.trim()
  return (
    <div className="space-y-2 py-3">
      <Label htmlFor={id}>{label}</Label>
      <Textarea
        id={id}
        rows={rows}
        value={typed}
        maxLength={max}
        placeholder={placeholder}
        onChange={(event) => setTyped(event.target.value)}
      />
      <p className="text-xs text-muted-foreground">{description}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          disabled={!changed || saving}
          onClick={() => {
            setSaving(true)
            void save(typed)
              .then(setTyped)
              .catch(() => toast.error(t('settings.bots.alwaysOn.saveFailed', 'Could not save.')))
              .finally(() => setSaving(false))
          }}
        >
          {t('settings.bots.alwaysOn.save', 'Save')}
        </Button>
        {extra?.(typed, setTyped)}
      </div>
    </div>
  )
}

/** What the project is for, shared by every bot on it. */
export function ProjectIntentEditor({ bot }: { bot: Bot }): React.JSX.Element | null {
  const t = useTranslate()
  const projectId = bot.projectId
  const [saved, setSaved] = useState<string | null>(null)
  useEffect(() => {
    if (!projectId) {
      return
    }
    let current = true
    void callBotRpc<{ text: string }>(bot, 'bots.projectIntent.get', { projectId })
      .then(({ text }) => current && setSaved(text))
      .catch(() => current && setSaved(''))
    return () => {
      current = false
    }
    // Only the project and the bot's computer decide what is read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, bot.hostId])
  if (!projectId || saved === null) {
    return null
  }
  const guide = t(
    'settings.bots.alwaysOn.intentGuide',
    'What it is for: \nWho it is for: \nWhat good looks like: \nWhat must never happen: \nDecided already: '
  )
  return (
    <EditableText
      label={t('settings.bots.alwaysOn.intent', 'Project intent')}
      description={t(
        'settings.bots.alwaysOn.intentDescription',
        'One per project, in your words. Every colleague on this project reads it, and reviews judge the work against it.'
      )}
      saved={saved}
      max={PROJECT_INTENT_MAX}
      rows={6}
      placeholder={guide}
      unfilled={guide}
      save={async (text) => {
        await callBotRpc(bot, 'bots.projectIntent.set', { projectId, text })
        setSaved(text.trim())
        return text.trim()
      }}
      extra={(typed, setTyped) =>
        typed.trim() === '' ? (
          <Button variant="outline" size="sm" onClick={() => setTyped(guide)}>
            {t('settings.bots.alwaysOn.intentStart', 'Start from questions')}
          </Button>
        ) : null
      }
    />
  )
}

/** The bot's expert brief: what it wrote for itself, to read, edit, or have written again. */
export function ExpertBriefEditor({ bot }: { bot: Bot }): React.JSX.Element {
  const t = useTranslate()
  const { upNext } = useBotActivity(bot)
  const brief = upNext?.state.brief ?? ''
  // Kept as one line, like the brief a review saves.
  const setBrief = (text: string): Promise<string> =>
    callBotRpc(bot, 'bots.alwaysOn.setBrief', { botId: bot.id, text }).then(() =>
      text.replace(/\s+/g, ' ').trim()
    )
  return (
    <EditableText
      label={t('settings.bots.alwaysOn.brief', 'Expert brief')}
      description={
        brief
          ? upNext?.state.briefByOwner
            ? t(
                'settings.bots.alwaysOn.briefYours',
                'You edited this. {{name}} keeps your wording and reviews from it.',
                { name: bot.name }
              )
            : t(
                'settings.bots.alwaysOn.briefDescription',
                '{{name}} wrote this for itself: the standards it reviews by. Edit it to change how it thinks.',
                { name: bot.name }
              )
          : t(
              'settings.bots.alwaysOn.briefNone',
              '{{name}} writes this during its next review: the standards a senior person in your field holds the work to. You can also write it yourself.',
              { name: bot.name }
            )
      }
      saved={brief}
      max={ALWAYS_ON_LIMITS.brief}
      rows={6}
      placeholder={t(
        'settings.bots.alwaysOn.briefPlaceholder',
        'What a senior person checks first, how work like this fails, what counts as proof'
      )}
      save={setBrief}
      extra={() =>
        brief ? (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void setBrief('').catch(() =>
                toast.error(t('settings.bots.alwaysOn.saveFailed', 'Could not save.'))
              )
            }}
          >
            {t('settings.bots.alwaysOn.briefReset', 'Have it written again')}
          </Button>
        ) : null
      }
    />
  )
}
