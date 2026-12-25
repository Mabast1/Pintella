// OctoTEK: a colleague's role as a small colored badge by its name (see octotek-bot-role.ts).
import { useRef, useState } from 'react'
import { Input } from '@/components/ui/input'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { isImeCompositionKeyDown } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import type { Bot } from '../../../../shared/bot-types'
import {
  BOT_ROLE_MAX_LENGTH,
  botRoleColor,
  botRoleLabel,
  cleanBotRole,
  type BotRoleColor
} from '../../../../shared/branding/octotek-bot-role'
import type { BotUpdateParams } from '../../../../shared/rpc-contract/bots-params'
import { useBotHome } from '../settings/bots/use-bot-home-file'
import { useBotSoulDescription } from './settings-view/bot-soul-description'
import { BotRoleColorPicker } from './BotRoleColorPicker'

export type BotRole = { label: string; color: BotRoleColor }

/** Its badge's role; reads SOUL.md only when the owner hasn't typed one and no description is given. */
export function useBotRole(bot: Bot, description?: string | null): BotRole | null {
  const home = useBotHome(bot)
  const read = useBotSoulDescription(bot.role || description !== undefined ? null : home)
  const label = botRoleLabel(bot, description === undefined ? read : description)
  return label ? { label, color: botRoleColor(bot, label) } : null
}

export function BotRoleBadge({
  role,
  className
}: {
  role: BotRole | null
  className?: string
}): React.JSX.Element | null {
  if (!role) {
    return null
  }
  return (
    <span
      data-octotek-role-badge={role.color}
      className={cn(
        'inline-flex h-4 max-w-28 shrink-0 items-center truncate rounded-full px-1.5 text-3xs leading-4 font-medium',
        className
      )}
    >
      <span className="truncate">{role.label}</span>
    </span>
  )
}

/** The badge in the bot's settings card: a click edits it; an empty field goes back to the picked one. */
export function BotRoleInlineEdit({
  bot,
  update
}: {
  bot: Bot
  update: (updates: BotUpdateParams['updates']) => Promise<Bot | null>
}): React.JSX.Element {
  const t = useTranslate()
  const role = useBotRole(bot)
  const [value, setValue] = useState<string | null>(null)
  const cancelled = useRef(false)
  const save = async (): Promise<void> => {
    if (value === null || cancelled.current) {
      return
    }
    const next = cleanBotRole(value)
    if (next !== (bot.role ?? role?.label ?? '')) {
      await update({ role: next || null })
    }
    setValue(null)
  }
  if (value !== null) {
    return (
      <Input
        autoFocus
        value={value}
        maxLength={BOT_ROLE_MAX_LENGTH}
        placeholder={t('octotek.role.placeholder', 'Role, e.g. Engineer')}
        aria-label={t('octotek.role.label', 'Role')}
        spellCheck={false}
        autoComplete="off"
        surface="inline"
        className="h-5 w-32 px-1.5 text-2xs"
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setValue(event.target.value)}
        onBlur={() => void save()}
        onKeyDown={(event) => {
          if (isImeCompositionKeyDown(event)) {
            return
          }
          if (event.key === 'Enter') {
            event.preventDefault()
            event.currentTarget.blur()
          } else if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            cancelled.current = true
            setValue(null)
          }
        }}
      />
    )
  }
  const tip = bot.role
    ? t('octotek.role.ownTip', 'Click to change the role. Clear it to pick one from the Soul.')
    : t('octotek.role.autoTip', 'Picked from its name and Soul. Click to type your own.')
  return (
    <span className="flex shrink-0 items-center gap-1">
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className="flex shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={t('octotek.role.edit', 'Edit role')}
            onClick={() => {
              cancelled.current = false
              setValue(bot.role ?? role?.label ?? '')
            }}
          >
            {role ? (
              <BotRoleBadge role={role} className="cursor-text" />
            ) : (
              <span className="inline-flex h-4 items-center rounded-full border border-dashed border-border px-1.5 text-3xs leading-4 text-muted-foreground">
                {t('octotek.role.add', '+ Role')}
              </span>
            )}
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" className="max-w-64">
          {tip}
        </TooltipContent>
      </Tooltip>
      {role ? <BotRoleColorPicker bot={bot} role={role} update={update} /> : null}
    </span>
  )
}
