import { useEffect, useState } from 'react'
import { Check, CornerDownLeft, Loader2 } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { ProductLockup } from '@/branding/ProductLockup'
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'
import { isEditableTarget } from '@/lib/text-input/focus/editable-target'
import {
  getScreenSubmitModifierLabel,
  isScreenSubmitShortcut
} from '@/lib/keyboard/screen-submit-shortcut'
import logo from '../../../../resources/logo.svg'
import { PRODUCT_DISPLAY_NAME } from '../../../shared/branding/product-brand'
import { WORK_ROLES, readWorkRole } from '../../../shared/work-mode/work-roles'
import type { WorkRoleId } from '../../../shared/work-mode/work-mode-types'
import { workModeCopy, workRoleCopy } from './work-role-copy'
import { workRolePackTemplates } from '../../../shared/work-mode/work-role-packs'
import { botTemplateWord } from '../../../shared/bots/create/bot-template-text'
import { BotTemplateMascot } from '@/components/bots/templates/BotTemplateMascot'

type WorkRolePickerProps = {
  initialRole?: WorkRoleId
  /** Saves the role; resolves false when saving failed so the picker stays open. */
  onPick: (role: WorkRoleId) => Promise<boolean>
  onSetUpLater: () => void
}

/** First-run "What kind of work do you do?", in the welcome flow's own frame. */
export function WorkRolePicker({
  initialRole,
  onPick,
  onSetUpLater
}: WorkRolePickerProps): React.JSX.Element {
  const t = useTranslate()
  const [selected, setSelected] = useState<WorkRoleId | null>(initialRole ?? null)
  const [saving, setSaving] = useState(false)
  const selectedRole = readWorkRole(selected)
  const mode = selectedRole ? workModeCopy(selectedRole.defaultMode, t) : null
  const pack = workRolePackTemplates(selected)

  const submit = async (): Promise<void> => {
    if (!selected || saving) {
      return
    }
    setSaving(true)
    const saved = await onPick(selected)
    if (!saved) {
      setSaving(false)
    }
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (isEditableTarget(event.target) || !isScreenSubmitShortcut(event)) {
        return
      }
      event.preventDefault()
      void submit()
    }
    addAppKeyListener('keydown', onKeyDown)
    return () => removeAppKeyListener('keydown', onKeyDown)
  })

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center overflow-hidden bg-black/50 p-4 text-foreground"
      data-work-role-overlay
    >
      <div
        className="absolute inset-x-0 top-0 h-8"
        style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
      />
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="work-role-picker-title"
        data-work-role-picker
        className="relative flex h-[calc(100vh-2rem)] max-h-[960px] min-h-0 w-[calc(100vw-2rem)] max-w-[1100px] flex-col overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-[0_10px_24px_rgba(0,0,0,0.18)]"
      >
        <div className="relative flex h-full min-h-0 flex-col px-6 pb-6 pt-8 sm:px-8 sm:pb-8 sm:pt-9">
          <div className="flex items-center gap-3 text-base font-semibold tracking-tight">
            <img
              src={logo}
              alt=""
              aria-hidden="true"
              className="h-7 w-auto shrink-0 invert dark:invert-0"
            />
            <ProductLockup size="compact" />
          </div>

          <div className="mt-14 shrink-0">
            <div className="mb-2 text-xs font-medium uppercase tracking-[0.18em] text-muted-foreground">
              {t('workMode.picker.eyebrow', 'Welcome to {{product}}', {
                product: PRODUCT_DISPLAY_NAME
              })}
            </div>
            <h1
              id="work-role-picker-title"
              className="text-[34px] font-semibold leading-[1.15] tracking-tight text-foreground"
            >
              {t('workMode.picker.title', 'What kind of work do you do?')}
            </h1>
            <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">
              {t(
                'workMode.picker.subtitle',
                'We’ll set {{product}} up to fit how you work. Change it any time in Settings.',
                { product: PRODUCT_DISPLAY_NAME }
              )}
            </p>
          </div>

          <div className="scrollbar-sleek mt-10 min-h-0 flex-1 overflow-y-auto pr-1">
            <RadioGroup
              value={selected ?? ''}
              onValueChange={(value) => setSelected(readWorkRole(value)?.id ?? null)}
              aria-label={t('workMode.picker.title', 'What kind of work do you do?')}
              className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
            >
              {WORK_ROLES.map((role) => {
                const copy = workRoleCopy(role.id, t)
                const Icon = copy.icon
                const isSelected = selected === role.id
                return (
                  <RadioGroupItem
                    key={role.id}
                    value={role.id}
                    variant="media"
                    data-work-role={role.id}
                    className={cn(
                      'flex-row items-start gap-4 p-5',
                      // The catch-all spans the row so the six named roles sit in an even grid.
                      role.id === 'other' && 'sm:col-span-2 lg:col-span-3 sm:items-center sm:py-4'
                    )}
                  >
                    <span
                      aria-hidden
                      className={cn(
                        'grid size-10 shrink-0 place-items-center rounded-lg border border-border bg-muted/50 text-muted-foreground transition-colors',
                        'group-data-[state=checked]:border-foreground/30 group-data-[state=checked]:bg-foreground group-data-[state=checked]:text-background'
                      )}
                    >
                      <Icon className="size-5" />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="flex items-center gap-2 text-sm font-medium text-foreground">
                        {copy.label}
                        <span
                          className={cn(
                            'ml-auto grid size-4 shrink-0 place-items-center rounded-full border transition-colors',
                            isSelected
                              ? 'border-foreground bg-foreground text-background'
                              : 'border-input'
                          )}
                        >
                          {isSelected ? <Check className="size-2.5" strokeWidth={3.5} /> : null}
                        </span>
                      </span>
                      <span className="text-xs leading-relaxed text-muted-foreground">
                        {copy.line}
                      </span>
                    </span>
                  </RadioGroupItem>
                )
              })}
            </RadioGroup>

            <p
              aria-live="polite"
              className="mt-5 min-h-10 px-1 text-sm leading-relaxed text-muted-foreground"
              data-work-mode-summary
            >
              {mode ? (
                <>
                  <span className="font-medium text-foreground">
                    {t('workMode.picker.modeLabel', '{{mode}} mode.', { mode: mode.label })}
                  </span>{' '}
                  {mode.summary}
                </>
              ) : null}
            </p>

            {pack.length > 0 ? (
              <div
                data-work-role-pack
                className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-2 px-1 text-sm text-muted-foreground"
              >
                <span className="flex -space-x-1.5" aria-hidden>
                  {pack.map((template) => (
                    <BotTemplateMascot
                      key={template.id}
                      template={template}
                      className="size-7 rounded-lg ring-2 ring-card"
                    />
                  ))}
                </span>
                <span>
                  <span className="font-medium text-foreground">
                    {t('workMode.picker.packLabel', 'Comes with {{count}} ready-made colleagues:', {
                      count: pack.length
                    })}
                  </span>{' '}
                  {pack.map((template) => botTemplateWord(template, 'name', t)).join(', ')}.
                </span>
              </div>
            ) : null}
          </div>

          <footer className="mt-6 flex flex-none items-center justify-between border-t border-border pt-5">
            <button
              className="rounded-md px-3 py-2 text-sm text-muted-foreground hover:text-foreground disabled:cursor-not-allowed disabled:opacity-60"
              disabled={saving}
              onClick={onSetUpLater}
            >
              {t('auto.components.onboarding.OnboardingFooter.111d3f8d92', 'Set up later')}
            </button>
            <button
              className="inline-flex items-center justify-center gap-2 rounded-md bg-primary px-5 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
              aria-busy={saving}
              disabled={!selected || saving}
              onClick={() => void submit()}
            >
              {saving ? <Loader2 className="size-4 animate-spin" /> : null}
              {t('components.onboarding.flow.actions.continue', 'Continue')}
              <span className="ml-1 inline-flex items-center gap-0.5 rounded border border-primary-foreground/20 px-1.5 py-0.5 text-[10px] font-medium leading-none text-current/80">
                <span>{getScreenSubmitModifierLabel()}</span>
                <CornerDownLeft className="size-3" />
              </span>
            </button>
          </footer>
        </div>
      </section>
    </div>
  )
}
