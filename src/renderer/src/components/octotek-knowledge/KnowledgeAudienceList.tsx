import React from 'react'
import { User, Users, UsersRound } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import type { KbAccessEntry } from '../../../../shared/octotek/knowledge'
import { kbGroupName } from './knowledge-import-labels'
import { kbLevelLabel } from './knowledge-labels'

const entryKey = (entry: KbAccessEntry): string =>
  `${entry.principalType}:${entry.principalId ?? ''}`

/** People, groups and "everyone" with what each can do: who gains, loses or will have access. */
export function KnowledgeAudienceList({
  title,
  entries,
  orgName
}: {
  title: string
  entries: readonly KbAccessEntry[]
  orgName: string
}): React.JSX.Element | null {
  const t = useTranslate()
  if (entries.length === 0) {
    return null
  }
  return (
    <div className="min-w-0">
      <h3 className="text-xs font-semibold">{title}</h3>
      <ul className="mt-1 space-y-0.5 text-[13px] text-muted-foreground">
        {entries.map((entry) => {
          const group = entry.principalType === 'group' ? kbGroupName(entry, [], t) : null
          const Icon = entry.principalType === 'everyone' ? Users : group ? UsersRound : User
          return (
            <li key={entryKey(entry)} className="flex min-w-0 items-center gap-2">
              <Icon className="size-3.5 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1 truncate">
                {entry.principalType === 'everyone'
                  ? t('octotek.knowledge.share.everyoneIn', 'Everyone in {{organization}}', {
                      organization: orgName
                    })
                  : group
                    ? group.name
                    : (entry.email ?? t('octotek.knowledge.share.unknownPerson', 'Former member'))}
                {group?.detail ? <span className="ml-1.5 text-xs">{group.detail}</span> : null}
              </span>
              <span className="shrink-0">{kbLevelLabel(entry.level, t)}</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
