// "Your colleagues": the start screen's row of ready-made colleagues for the person's work role. A card
// opens the colleague's template page, where Use template… makes it; nothing is made from here. Cards
// for colleagues already made from the template drop out, and the row can be dismissed per role.
import { useState } from 'react'
import { ArrowRight, X } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { BotTemplateMascot } from '@/components/bots/templates/BotTemplateMascot'
import { openBotTemplates } from '@/components/bots/templates/bot-templates-open'
import { botTemplateCategoryLabel } from '@/components/bots/templates/bot-template-labels'
import { botTemplateWord } from '../../../shared/bots/create/bot-template-text'
import type { BotTemplate } from '../../../shared/bots/create/bot-templates'
import {
  workRolePackCategory,
  workRolePackTemplates
} from '../../../shared/work-mode/work-role-packs'
import type { WorkRoleId } from '../../../shared/work-mode/work-mode-types'

const DISMISSED_KEY = 'pintella.rolePack.dismissed'

function readDismissed(role: string): boolean {
  try {
    return window.localStorage.getItem(`${DISMISSED_KEY}.${role}`) === '1'
  } catch {
    return false
  }
}

function writeDismissed(role: string): void {
  try {
    window.localStorage.setItem(`${DISMISSED_KEY}.${role}`, '1')
  } catch {
    // Private storage off: the row simply shows again next time.
  }
}

/** The pack's colleagues not yet made from their template. */
export function rolePackTemplatesToOffer(
  role: unknown,
  madeFromTemplates: ReadonlySet<string>
): BotTemplate[] {
  return workRolePackTemplates(role).filter((template) => !madeFromTemplates.has(template.id))
}

function selectWorkRole(settings: { workRole?: WorkRoleId } | null): WorkRoleId | undefined {
  return settings?.workRole
}

export function RoleColleaguePackRow(): React.JSX.Element | null {
  const t = useTranslate()
  const role = useAppStoreKey('settings', selectWorkRole)
  const botsEnabled = useBotsEnabled()
  const bots = useBots(botsEnabled)
  const [dismissed, setDismissed] = useState(() => (role ? readDismissed(role) : false))
  const category = workRolePackCategory(role)
  if (!role || !category || !botsEnabled || dismissed) {
    return null
  }
  const made = new Set(bots.flatMap((bot) => (bot.templateId ? [bot.templateId] : [])))
  const offered = rolePackTemplatesToOffer(role, made)
  if (offered.length === 0) {
    return null
  }
  return (
    <section
      data-role-colleague-pack={category}
      aria-labelledby="role-colleague-pack-title"
      className="mt-4 w-full"
    >
      <div className="mb-2 flex items-center gap-2">
        <h2 id="role-colleague-pack-title" className="text-xs font-medium text-muted-foreground">
          {t('workMode.pack.title', 'Ready-made colleagues for {{role}}', {
            role: botTemplateCategoryLabel(category, t)
          })}
        </h2>
        <button
          type="button"
          className="ml-auto inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:text-foreground"
          onClick={() => openBotTemplates(offered[0]?.id)}
        >
          {t('workMode.pack.browse', 'See all')}
          <ArrowRight className="size-3" aria-hidden />
        </button>
        <button
          type="button"
          aria-label={t('workMode.pack.dismiss', 'Hide suggested colleagues')}
          className="grid size-5 place-items-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
          onClick={() => {
            writeDismissed(role)
            setDismissed(true)
          }}
        >
          <X className="size-3" aria-hidden />
        </button>
      </div>
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {offered.map((template) => (
          <li key={template.id}>
            <button
              type="button"
              data-role-colleague={template.id}
              onClick={() => openBotTemplates(template.id)}
              className="group flex h-full w-full items-start gap-3 rounded-lg border border-border/80 bg-secondary/40 p-3 text-left transition-colors hover:border-foreground/20 hover:bg-accent"
            >
              <BotTemplateMascot template={template} className="size-9 shrink-0 rounded-lg" />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-sm font-medium leading-snug text-foreground">
                  {botTemplateWord(template, 'name', t)}
                </span>
                <span className="line-clamp-2 text-xs leading-snug text-muted-foreground">
                  {botTemplateWord(template, 'line', t)}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
