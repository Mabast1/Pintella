// The inbox's to-dos only you can decide: listed until they are, opened or not.
import type { Bot } from '../../../../../shared/bot-types'
import type { HostAccessRequest } from '@/lib/bot-access-requests'
import { readBotWaitingActionsOf } from '@/lib/bot-catalog-snapshot'
import { botRefKey } from '@/lib/bot-hosts'
import type { ActivityInboxBot } from './activity-inbox'
import type { ActivityInboxEntry } from './activity-inbox-entries'

/** One for each bot whose standing instruction actions wait for your OK, and one for each access request. */
export function requestEntries(
  sources: { bots: readonly ActivityInboxBot[]; requests: readonly HostAccessRequest[] },
  bots: readonly Bot[]
): ActivityInboxEntry[] {
  return [
    ...sources.bots.flatMap(({ bot }): ActivityInboxEntry[] => {
      const waiting = readBotWaitingActionsOf(bot)
      return waiting
        ? [
            {
              kind: 'waiting',
              key: `waiting:${botRefKey(bot)}`,
              ...waiting,
              bot,
              read: false,
              todo: true
            }
          ]
        : []
    }),
    ...sources.requests.map((request): ActivityInboxEntry => ({
      kind: 'access',
      key: `access:${request.hostId}:${request.requestId}`,
      at: request.createdAt,
      request,
      bot: bots.find((bot) => bot.id === request.botId && bot.hostId === request.hostId) ?? null
    }))
  ]
}
