import React, { useEffect, useState } from 'react'
import { ExternalLink, Users, UsersRound, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogError } from '@/components/ui/dialog-parts'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import {
  kbServerError,
  type KbAccess,
  type KbAccessEntry,
  type KbItem,
  type KbLevel,
  type KbPerson,
  type KbResult
} from '../../../../shared/octotek/knowledge'
import type { KbGrantTarget, KbScope } from '../../../../shared/octotek/knowledge-bridge'
import type { KbGroup } from '../../../../shared/octotek/knowledge-imports'
import { KnowledgeLevelSelect } from './KnowledgeLevelSelect'
import { KnowledgeShareAdd } from './KnowledgeShareAdd'
import { kb } from './knowledge-client'
import { kbGroupName } from './knowledge-import-labels'
import { kbErrorText, kbLevelLabel, kbPersonName } from './knowledge-labels'

const targetOf = (entry: KbAccessEntry): KbGrantTarget => ({
  principalType: entry.principalType,
  principalId: entry.principalId
})
const takenKey = (entry: KbAccessEntry): string =>
  entry.principalType === 'everyone' ? 'everyone' : (entry.principalId ?? '')

type Question = 'restrict' | 'inherit'

/** Who has access to one folder or file, where each entry comes from, and the ways to change it. */
export function KnowledgeShareDialog({
  scope,
  item,
  orgName,
  groups: groupOptions,
  onChanged,
  onClose
}: {
  scope: KbScope
  item: KbItem
  orgName: string
  /** Left out where groups do not exist: a private library, or a service without them. */
  groups?: { canManage: boolean }
  onChanged: () => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [access, setAccess] = useState<KbAccess | null>(null)
  const [people, setPeople] = useState<KbPerson[]>([])
  const [groups, setGroups] = useState<KbGroup[]>([])
  const withGroups = groupOptions !== undefined
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [question, setQuestion] = useState<Question | null>(null)

  useEffect(() => {
    let stale = false
    void Promise.all([
      kb().access(scope, item.id),
      kb().people(),
      withGroups ? kb().groups().catch(kbServerError) : null
    ]).then(([list, roster, teams]) => {
      if (stale) {
        return
      }
      setGroups(teams?.ok ? teams.value : [])
      if (list.ok) {
        setAccess(list.value)
      } else {
        setError(list.error)
      }
      setPeople(roster.ok ? roster.value : [])
    })
    return () => {
      stale = true
    }
  }, [item.id, scope, withGroups])

  const change = async (call: () => Promise<KbResult<KbAccess>>): Promise<void> => {
    setWorking(true)
    setError(null)
    const result = await call().catch(kbServerError)
    setWorking(false)
    if (result.ok) {
      setAccess(result.value)
      setQuestion(null)
      onChanged()
    } else {
      setError(result.error)
    }
  }

  const own = access?.entries.filter((entry) => !entry.inherited) ?? []
  const taken = new Set(own.map(takenKey))
  const everyone = t('octotek.knowledge.share.everyoneIn', 'Everyone in {{organization}}', {
    organization: orgName
  })
  const modeLine =
    access?.access === 'restricted'
      ? withGroups
        ? t(
            'octotek.knowledge.share.modeRestrictedGroups',
            'Only the people and groups listed here have access.'
          )
        : t('octotek.knowledge.share.modeRestricted', 'Only the people listed here have access.')
      : access?.access === 'shared'
        ? withGroups
          ? t(
              'octotek.knowledge.share.modeSharedGroups',
              'Has the access of its folder, plus the people and groups added here.'
            )
          : t(
              'octotek.knowledge.share.modeShared',
              'Has the access of its folder, plus the people added here.'
            )
        : t('octotek.knowledge.share.modeInherited', 'Has the same access as its folder.')
  const openGroups = async (): Promise<void> => {
    setError(null)
    const opened = await kb()
      .openGroupsConsole()
      .catch(() => false)
    if (!opened) {
      setError('console_not_opened')
    }
  }

  const entryRow = (entry: KbAccessEntry): React.JSX.Element => {
    const person =
      entry.principalType === 'everyone'
        ? {
            name: everyone,
            detail: t('octotek.knowledge.share.guestsNote', 'Guests are not included.')
          }
        : entry.principalType === 'group'
          ? kbGroupName(entry, groups, t)
          : kbPersonName(entry, people, t)
    const from = entry.inherited
      ? t('octotek.knowledge.share.from', 'From {{folder}}', {
          folder: entry.fromItemName ?? t('octotek.knowledge.share.aFolderAbove', 'a folder above')
        })
      : null
    // A group keeps its size next to where the entry comes from.
    const source =
      from && entry.principalType === 'group' && person.detail
        ? `${person.detail} · ${from}`
        : (from ?? person.detail)
    return (
      <li
        key={`${entry.inherited ? 'in' : 'own'}:${takenKey(entry)}`}
        className="flex min-h-11 items-center gap-2.5 py-1.5"
      >
        {entry.principalType === 'everyone' ? (
          <Users className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        ) : entry.principalType === 'group' ? (
          <UsersRound className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        ) : null}
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium">{person.name}</p>
          {source ? <p className="truncate text-xs text-muted-foreground">{source}</p> : null}
        </div>
        {entry.inherited ? (
          <span className="shrink-0 pr-9 text-xs text-muted-foreground">
            {kbLevelLabel(entry.level, t)}
          </span>
        ) : (
          <>
            <KnowledgeLevelSelect
              value={entry.level}
              disabled={working}
              label={t('octotek.knowledge.share.levelFor', 'What {{name}} can do', {
                name: person.name
              })}
              onChange={(level: KbLevel) =>
                void change(() => kb().share(scope, item.id, targetOf(entry), level))
              }
            />
            <Button
              type="button"
              variant="ghost"
              size="icon-toolbar"
              disabled={working}
              aria-label={t('octotek.knowledge.share.remove', 'Remove {{name}}', {
                name: person.name
              })}
              onClick={() => void change(() => kb().unshare(scope, item.id, targetOf(entry)))}
            >
              <X className="size-4" />
            </Button>
          </>
        )}
      </li>
    )
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !working && onClose()}>
      <DialogContent size="form" scrollable busy={working}>
        <DialogHeader>
          <DialogTitle>
            {question === 'restrict'
              ? t('octotek.knowledge.share.restrictTitle', 'Restrict access to "{{name}}"?', {
                  name: item.name
                })
              : question === 'inherit'
                ? t('octotek.knowledge.share.inheritTitle', "Use the folder's access again?")
                : t('octotek.knowledge.share.title', 'Share "{{name}}"', { name: item.name })}
          </DialogTitle>
          <DialogDescription>
            {question === 'restrict'
              ? t(
                  'octotek.knowledge.share.restrictBody',
                  'It stops following its folder. It starts as a copy of the people who have access now, and from then on only changes you make here apply.'
                )
              : question === 'inherit'
                ? t(
                    'octotek.knowledge.share.inheritBody',
                    'The list made for this item is removed. Everyone with access to its folder gets access again, and people added only here lose it.'
                  )
                : modeLine}
          </DialogDescription>
        </DialogHeader>
        {question ? null : access ? (
          <div className="grid min-w-0 gap-3">
            <KnowledgeShareAdd
              people={people}
              groups={groups}
              orgName={orgName}
              taken={taken}
              disabled={working}
              onAdd={(target, level) =>
                void change(() => kb().share(scope, item.id, target, level))
              }
            />
            {groupOptions?.canManage ? (
              <Button
                type="button"
                variant="link"
                size="inlineText"
                className="w-fit"
                onClick={() => void openGroups()}
              >
                {t('octotek.knowledge.share.manageGroups', 'Manage groups')}
                <ExternalLink />
              </Button>
            ) : null}
            <div>
              <h3 className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
                {t('octotek.knowledge.share.whoHasAccess', 'Who has access')}
              </h3>
              <ul className="divide-y divide-border/50">
                {[...own, ...access.entries.filter((entry) => entry.inherited)].map(entryRow)}
              </ul>
            </div>
          </div>
        ) : error ? null : (
          <div
            className="flex h-24 items-center justify-center text-muted-foreground"
            role="status"
          >
            <LoadingSpinner className="size-4" />
          </div>
        )}
        {error ? <DialogError>{kbErrorText(error, t)}</DialogError> : null}
        {question ? (
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={working}
              onClick={() => {
                setQuestion(null)
                setError(null)
              }}
            >
              {t('octotek.knowledge.move.back', 'Back')}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={working}
              onClick={() =>
                void change(() =>
                  question === 'restrict'
                    ? kb().restrict(scope, item.id)
                    : kb().inherit(scope, item.id)
                )
              }
            >
              {question === 'restrict'
                ? t('octotek.knowledge.share.restrict', 'Restrict access')
                : t('octotek.knowledge.share.inherit', "Use the folder's access again")}
            </Button>
          </DialogFooter>
        ) : (
          <DialogFooter
            start={
              access && item.kind !== 'department' ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={working}
                  onClick={() => {
                    setError(null)
                    setQuestion(access.access === 'restricted' ? 'inherit' : 'restrict')
                  }}
                >
                  {access.access === 'restricted'
                    ? t('octotek.knowledge.share.inherit', "Use the folder's access again")
                    : t('octotek.knowledge.share.restrict', 'Restrict access')}
                </Button>
              ) : undefined
            }
          >
            <Button type="button" size="sm" disabled={working} onClick={onClose}>
              {t('octotek.knowledge.share.done', 'Done')}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}
