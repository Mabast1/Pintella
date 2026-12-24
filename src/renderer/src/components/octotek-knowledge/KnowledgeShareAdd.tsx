import React, { useState } from 'react'
import { ChevronsUpDown, Users, UsersRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator
} from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useTranslate } from '@/i18n/use-translate'
import type { KbLevel, KbPerson } from '../../../../shared/octotek/knowledge'
import type { KbGrantTarget } from '../../../../shared/octotek/knowledge-bridge'
import type { KbGroup } from '../../../../shared/octotek/knowledge-imports'
import { KnowledgeLevelSelect } from './KnowledgeLevelSelect'
import { kbMemberCount } from './knowledge-import-labels'

type Picked = { target: KbGrantTarget; label: string }

/** Add a person or a group from the organization, or everyone in it, at a level. */
export function KnowledgeShareAdd({
  people,
  groups,
  orgName,
  taken,
  disabled,
  onAdd
}: {
  people: readonly KbPerson[]
  /** Empty where the organization has no groups, or the service has none yet. */
  groups: readonly KbGroup[]
  orgName: string
  /** Keys already on this item's own list: `everyone`, or the id of a person or group. */
  taken: ReadonlySet<string>
  disabled: boolean
  onAdd: (target: KbGrantTarget, level: KbLevel) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [picked, setPicked] = useState<Picked | null>(null)
  const [level, setLevel] = useState<KbLevel>('viewer')
  const everyone = t('octotek.knowledge.share.everyoneIn', 'Everyone in {{organization}}', {
    organization: orgName
  })
  const choose = (next: Picked): void => {
    setPicked(next)
    setOpen(false)
  }
  const available = people.filter((person) => !taken.has(person.userId))
  const availableGroups = groups.filter((group) => !taken.has(group.id))
  const addLabel =
    groups.length > 0
      ? t('octotek.knowledge.share.addLabelGroups', 'Add a person or group')
      : t('octotek.knowledge.share.addLabel', 'Add a person')
  return (
    <div className="grid gap-1.5">
      <div className="flex min-w-0 items-center gap-2">
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="sm"
              role="combobox"
              aria-expanded={open}
              aria-label={addLabel}
              disabled={disabled}
              className="min-w-0 flex-1 justify-between"
            >
              <span
                className={
                  picked ? 'truncate font-normal' : 'truncate font-normal text-muted-foreground'
                }
              >
                {picked?.label ?? addLabel}
              </span>
              <ChevronsUpDown className="size-3.5 shrink-0 opacity-50" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-(--radix-popover-trigger-width)">
            <Command>
              <CommandInput
                placeholder={
                  groups.length > 0
                    ? t('octotek.knowledge.share.searchPeopleGroups', 'Search people and groups')
                    : t('octotek.knowledge.share.searchPeople', 'Search by name or email')
                }
              />
              <CommandList>
                <CommandEmpty>
                  {t('octotek.knowledge.share.noPeople', 'Nobody found.')}
                </CommandEmpty>
                {taken.has('everyone') ? null : (
                  <>
                    <CommandGroup>
                      <CommandItem
                        value={everyone}
                        onSelect={() =>
                          choose({
                            target: { principalType: 'everyone', principalId: null },
                            label: everyone
                          })
                        }
                      >
                        <Users className="size-4 text-muted-foreground" aria-hidden />
                        <span className="min-w-0 flex-1 truncate">{everyone}</span>
                      </CommandItem>
                    </CommandGroup>
                    <CommandSeparator />
                  </>
                )}
                {availableGroups.length > 0 ? (
                  <>
                    <CommandGroup heading={t('octotek.knowledge.share.groups', 'Groups')}>
                      {availableGroups.map((group) => (
                        <CommandItem
                          key={group.id}
                          value={`${group.name} ${group.id}`}
                          onSelect={() =>
                            choose({
                              target: { principalType: 'group', principalId: group.id },
                              label: group.name
                            })
                          }
                        >
                          <UsersRound className="size-4 text-muted-foreground" aria-hidden />
                          <span className="min-w-0 flex-1 truncate">{group.name}</span>
                          <span className="shrink-0 text-xs text-muted-foreground">
                            {kbMemberCount(group.memberCount, t)}
                          </span>
                        </CommandItem>
                      ))}
                    </CommandGroup>
                    <CommandSeparator />
                  </>
                ) : null}
                <CommandGroup
                  heading={
                    groups.length > 0 ? t('octotek.knowledge.share.people', 'People') : undefined
                  }
                >
                  {available.map((person) => {
                    const label = person.name ?? person.email ?? person.userId
                    return (
                      <CommandItem
                        key={person.userId}
                        value={`${person.name ?? ''} ${person.email ?? ''} ${person.userId}`}
                        onSelect={() =>
                          choose({
                            target: { principalType: 'user', principalId: person.userId },
                            label
                          })
                        }
                      >
                        <span className="min-w-0 flex-1 truncate">
                          {label}
                          {person.name && person.email ? (
                            <span className="ml-1.5 text-xs text-muted-foreground">
                              {person.email}
                            </span>
                          ) : null}
                        </span>
                      </CommandItem>
                    )
                  })}
                </CommandGroup>
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
        <KnowledgeLevelSelect
          value={level}
          disabled={disabled}
          label={t('octotek.knowledge.share.levelLabel', 'What they can do')}
          onChange={setLevel}
        />
        <Button
          type="button"
          size="sm"
          disabled={disabled || !picked}
          onClick={() => {
            if (picked) {
              onAdd(picked.target, level)
              setPicked(null)
            }
          }}
        >
          {t('octotek.knowledge.share.add', 'Add')}
        </Button>
      </div>
      {picked?.target.principalType === 'everyone' ? (
        <p className="text-xs text-muted-foreground">
          {t('octotek.knowledge.share.guestsNote', 'Guests are not included.')}
        </p>
      ) : null}
    </div>
  )
}
