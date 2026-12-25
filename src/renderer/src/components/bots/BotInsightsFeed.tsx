// Every Always on bot's open insights in one place, grouped by project. Shown only once a bot
// reviews a project, so nothing changes for anyone who never turns Always on on.
import { useCallback, useMemo, useState } from 'react'
import { Lightbulb } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { markBotUpNextSeen } from '@/lib/bot-up-next-unseen'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { Bot } from '../../../../shared/bot-types'
import { reviewsProject } from '../../../../shared/bots/bot-always-on'
import { insightList } from '../../../../shared/bots/bot-insight'
import { InsightsBrief } from './BotInsightsBrief'
import { isInsight } from './BotInsightsSection'
import { UpNextRow } from './automations/BotUpNextSection'
import { useBotActivity } from './work/use-bot-activity'

function BotFeedRows({ bot }: { bot: Bot }): React.JSX.Element {
  const t = useTranslate()
  const { upNext } = useBotActivity(bot)
  // Findings first, then ideas and open questions, as in the colleague's own panel.
  const insights = useMemo(() => {
    const open = (upNext?.items ?? []).filter(isInsight)
    return [
      ...open.filter((item) => insightList(item.kind) === 'findings'),
      ...open.filter((item) => insightList(item.kind) !== 'findings')
    ]
  }, [upNext?.items])
  const seenAt = upNext?.state.seenAt ?? 0
  return (
    <div role="group" aria-label={bot.name}>
      <p className="px-2 pt-1 pb-0.5 text-2xs font-medium text-muted-foreground select-none">
        {bot.name}
      </p>
      {insights.length === 0 ? (
        <p className="px-2 py-1 text-xs text-muted-foreground">
          {upNext?.state.running
            ? t('bots.insights.reviewing', 'Reviewing the project…')
            : t('bots.insights.feedNone', 'Nothing open.')}
        </p>
      ) : (
        insights.map((item) => (
          <UpNextRow key={item.id} bot={bot} item={item} unseen={item.createdAt > seenAt} />
        ))
      )}
    </div>
  )
}

/** The Bots header's Insights button; absent until a bot has Always on reviewing a project. */
export function BotInsightsFeedButton(): React.JSX.Element | null {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const bots = useBots()
  const projects = useAppStoreKey('projects')
  const groups = useMemo(() => {
    const byProject = new Map<string, Bot[]>()
    for (const bot of bots) {
      if (reviewsProject(bot) && bot.projectId) {
        byProject.set(bot.projectId, [...(byProject.get(bot.projectId) ?? []), bot])
      }
    }
    return [...byProject].map(([id, members]) => ({
      id,
      name: projects.find((project) => project.id === id)?.displayName ?? '',
      members
    }))
  }, [bots, projects])
  const reviewers = useMemo(() => groups.flatMap((group) => group.members), [groups])
  // Reading the list is seeing it, as opening a colleague's own panel is.
  const show = useCallback(() => {
    setOpen(true)
    for (const bot of reviewers) {
      void markBotUpNextSeen(bot)
    }
  }, [reviewers])
  if (groups.length === 0) {
    return null
  }
  const label = t('bots.insights.title', 'Insights')
  return (
    <>
      <InsightsBrief bots={reviewers} onOpen={show} />
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="muted-field-icon"
            size="icon-xs"
            className="shrink-0"
            aria-label={label}
            onClick={show}
          >
            <Lightbulb className="size-3.5" strokeWidth={2.25} />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={6}>
          {label}
        </TooltipContent>
      </Tooltip>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent scrollable className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{label}</DialogTitle>
            <DialogDescription>
              {t(
                'bots.insights.feedDescription',
                'What your Always on colleagues found, by project.'
              )}
            </DialogDescription>
          </DialogHeader>
          <div
            className="scrollbar-sleek min-h-0 space-y-3 overflow-y-auto wrap-anywhere"
            // Start opens the bot's chat with the request ready, so the list gets out of its way.
            onClick={(event) => {
              if (event.target instanceof Element && event.target.closest('[data-insight-start]')) {
                setOpen(false)
              }
            }}
          >
            {groups.map((group) => (
              <section key={group.id} aria-label={group.name}>
                <h3 className="px-2 pb-1 text-xs font-medium">{group.name}</h3>
                {group.members.map((bot) => (
                  <BotFeedRows key={`${bot.hostId}:${bot.id}`} bot={bot} />
                ))}
              </section>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
