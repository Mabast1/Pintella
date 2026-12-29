// The inbox rows only you can decide: an access request, and what a bot's standing instructions wait to do.
import React from 'react'
import { Shield, UserPlus } from 'lucide-react'
import { openBotHomePanelFromSidebar } from '@/components/bots/sidebar/rows/BotRow'
import { standingHeldText } from '@/components/bots/standing/standing-copy'
import { useTranslate } from '@/i18n/use-translate'
import { reviewAccessRequest } from '@/lib/bot-access-requests'
import { botAvatar, type RowProps } from './activity-inbox-entries'
import { ActivityInboxRow, RowTimeLeft } from './ActivityInboxRow'
import { CONNECTOR_SOURCE_NAMES } from '../../../../../shared/connectors/external-conversation-link'

export function WaitingEntryRow({
  entry,
  isFirst,
  selected,
  onOpened
}: RowProps<'waiting'>): React.JSX.Element {
  const { bot } = entry
  const t = useTranslate()
  return (
    <ActivityInboxRow
      rowKey={entry.key}
      isFirst={isFirst}
      avatar={botAvatar(bot)}
      title={bot.name}
      timestamp={entry.at}
      line={standingHeldText(entry)}
      contextIcon={<Shield className="size-3" aria-hidden />}
      context={t('bots.standing.list.title', 'Standing instructions')}
      badge={t('activityInbox.toDo', 'To do')}
      selected={selected}
      onOpen={() => {
        onOpened(entry)
        openBotHomePanelFromSidebar(bot, () => {})
      }}
    />
  )
}

export function AccessEntryRow({
  entry,
  isFirst,
  selected,
  onOpened
}: RowProps<'access'>): React.JSX.Element {
  const { request, bot } = entry
  const t = useTranslate()
  // The name can be empty; the request toast falls back to the handle the same way.
  const requester = request.requester.name || request.requester.handle
  const source = CONNECTOR_SOURCE_NAMES[request.source]
  return (
    <ActivityInboxRow
      rowKey={entry.key}
      isFirst={isFirst}
      avatar={bot ? botAvatar(bot) : <UserPlus className="size-3.5 text-muted-foreground" />}
      title={bot?.name ?? requester}
      timestamp={request.createdAt}
      line={t('activityInbox.accessRequest', '{{name}} asked for access', { name: requester })}
      contextIcon={<UserPlus className="size-3" aria-hidden />}
      context={
        // Kept after it was decided or expired: no time left to count.
        entry.gone ? (
          t('activityInbox.accessContext', 'Access request · {{source}}', { source })
        ) : (
          <RowTimeLeft at={request.expiresAt}>
            {(left) =>
              t(
                'activityInbox.accessContextExpires',
                'Access request · {{source}} · Expires in {{left}}',
                { source, left }
              )
            }
          </RowTimeLeft>
        )
      }
      // A decision, not news: it stays until you decide it or it expires.
      badge={entry.gone ? undefined : t('activityInbox.toDo', 'To do')}
      selected={selected}
      onOpen={() => {
        onOpened(entry)
        // Answered since you opened it: reviewing it again would bring the closed request back.
        if (!entry.gone) {
          reviewAccessRequest(request)
        }
      }}
    />
  )
}
