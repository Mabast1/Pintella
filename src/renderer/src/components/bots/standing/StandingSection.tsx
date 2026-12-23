// Standing instructions in a colleague's Activity list: what waits for its owner, then what it watches.
import { useState } from 'react'
import { Pause, Play } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { useTranslate } from '@/i18n/use-translate'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import type { Bot } from '../../../../../shared/bot-types'
import type {
  StandingInstructionView,
  StandingListView
} from '../../../../../shared/bots/standing-instruction-view'
import type { StandingStepChoice } from '../../../../../shared/bots/standing-instruction-words'
import { BotPanelSection } from '../BotPanelSection'
import { botToolErrorMessage } from '../bot-tools-client'
import { useBotPanelFold } from '../use-bot-panel-fold'
import {
  answerStanding,
  chooseStanding,
  removeStanding,
  setAllStandingPaused,
  setStandingEnabled,
  tryStandingNow,
  useStandingList
} from './standing-client'
import { standingWhen } from './standing-copy'
import { StandingInstructionDialog } from './StandingInstructionDialog'
import { type StandingAnswer, StandingWaitingRow } from './StandingWaitingRow'

export type StandingSectionActions = {
  answer: StandingAnswer
  choose: (id: string, steps: StandingStepChoice[]) => Promise<unknown>
  setEnabled: (id: string, enabled: boolean) => Promise<unknown>
  resumeAll: () => Promise<unknown>
  tryNow: (id: string) => Promise<unknown>
  remove: (instruction: StandingInstructionView) => Promise<unknown>
  openLink: (url: string) => void
}

const showError = (caught: unknown): void => {
  toast.error(botToolErrorMessage(caught))
}

function InstructionRow({
  instruction,
  onOpen,
  onSetEnabled
}: {
  instruction: StandingInstructionView
  onOpen: () => void
  onSetEnabled: (enabled: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const { name, enabled, lastRun, watch } = instruction
  const toggle = enabled
    ? t('bots.standing.list.pause', 'Pause {{name}}', { name })
    : t('bots.standing.list.resume', 'Resume {{name}}', { name })
  return (
    <div className="flex items-start gap-1 rounded-md pr-1 hover:bg-accent">
      <button
        type="button"
        className="min-w-0 flex-1 rounded-md px-2 py-1.5 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        onClick={onOpen}
      >
        <span className="block text-sm text-foreground wrap-anywhere">{name}</span>
        <span className="block text-xs text-muted-foreground wrap-anywhere">
          {enabled ? standingWhen(watch) : t('bots.standing.list.paused', 'Paused')}
        </span>
        {enabled && lastRun?.error ? (
          <span className="block text-xs text-destructive wrap-anywhere">
            {t('bots.standing.list.failed', 'Couldn’t finish last time')}
          </span>
        ) : null}
      </button>
      <Button
        size="icon-xs"
        variant="ghost"
        className="mt-1.5"
        aria-label={toggle}
        title={toggle}
        onClick={() => onSetEnabled(!enabled)}
      >
        {enabled ? <Pause /> : <Play />}
      </Button>
    </div>
  )
}

/** Nothing to show until a colleague has one: chat is where they are made. */
export function StandingSectionView({
  bot,
  list,
  actions
}: {
  bot: Bot
  list: StandingListView
  actions: StandingSectionActions
}): React.JSX.Element | null {
  const t = useTranslate()
  const fold = useBotPanelFold(bot.id, 'instructions')
  const [openId, setOpenId] = useState<string | null>(null)
  const { instructions, waiting, recent, paused, readable } = list
  if (readable && instructions.length === 0 && waiting.length === 0) {
    return null
  }
  const open = instructions.find((entry) => entry.id === openId)
  return (
    <BotPanelSection
      className="rounded-lg"
      title={t('bots.standing.list.title', 'Standing instructions')}
      fold={fold}
      summary={
        fold.open ? null : (
          <>
            {instructions.length}
            {waiting.length > 0 ? (
              <span className="text-foreground">
                {' · '}
                {t('bots.standing.list.waiting', '{{count}} waiting', { count: waiting.length })}
              </span>
            ) : null}
          </>
        )
      }
    >
      {readable ? null : (
        <p role="alert" className="px-2 py-1 text-xs text-destructive">
          {t(
            'bots.standing.list.unreadable',
            'The saved instructions can’t be read, so none of them run. Updating the app may fix this.'
          )}
        </p>
      )}
      {paused ? (
        <div className="flex flex-wrap items-center gap-2 px-2 py-1 text-xs text-muted-foreground">
          <span>{t('bots.standing.list.allPaused', 'All standing instructions are paused.')}</span>
          <Button
            size="xs"
            variant="outline"
            onClick={() => void actions.resumeAll().catch(showError)}
          >
            {t('bots.standing.list.resumeAll', 'Resume all')}
          </Button>
        </div>
      ) : null}
      {waiting.map((entry) => (
        <StandingWaitingRow
          key={entry.key}
          entry={entry}
          instructionName={instructions.find(({ id }) => id === entry.instructionId)?.name}
          onAnswer={actions.answer}
          onOpenLink={actions.openLink}
        />
      ))}
      {instructions.map((instruction) => (
        <InstructionRow
          key={instruction.id}
          instruction={instruction}
          onOpen={() => setOpenId(instruction.id)}
          onSetEnabled={(enabled) =>
            void actions.setEnabled(instruction.id, enabled).catch(showError)
          }
        />
      ))}
      {open ? (
        <StandingInstructionDialog
          key={`${open.id}-${open.revision}`}
          bot={bot}
          instruction={open}
          recent={recent.filter(({ instructionId }) => instructionId === open.id)}
          onClose={() => setOpenId(null)}
          onChoose={(steps) => actions.choose(open.id, steps)}
          onTry={() => actions.tryNow(open.id)}
          onRemove={() => actions.remove(open)}
          onOpenLink={actions.openLink}
        />
      ) : null}
    </BotPanelSection>
  )
}

export function StandingSection({ bot }: { bot: Bot }): React.JSX.Element | null {
  const t = useTranslate()
  const confirm = useConfirmationDialog()
  const { value: list } = useStandingList(bot)
  if (!list) {
    return null
  }
  return (
    <StandingSectionView
      bot={bot}
      list={list}
      actions={{
        answer: (key, answer, edited) => answerStanding(bot, key, answer, edited),
        choose: (id, steps) => chooseStanding(bot, id, steps),
        setEnabled: (id, enabled) => setStandingEnabled(bot, id, enabled),
        resumeAll: () => setAllStandingPaused(bot, false),
        tryNow: (id) => tryStandingNow(bot, id),
        remove: async ({ id, name }) => {
          const confirmed = await confirm({
            title: t('bots.standing.remove.title', 'Remove “{{name}}”?', { name }),
            description: t(
              'bots.standing.remove.description',
              'It stops watching, and anything still waiting for you is dropped.'
            ),
            confirmLabel: t('bots.standing.detail.remove', 'Remove'),
            confirmVariant: 'destructive'
          })
          if (confirmed) {
            await removeStanding(bot, id)
          }
        },
        openLink: (url) => void openAppHttpLink(url)
      }}
    />
  )
}
