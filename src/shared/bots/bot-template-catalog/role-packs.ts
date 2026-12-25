// Pintella role packs: ready-made colleagues for each work role (see src/shared/work-mode/work-roles.ts).
import type { BotTemplate, BotTemplateCategory } from '../create/bot-templates'
import { BOT_TEMPLATES_BUILDING_HVAC } from './building-hvac'
import { BOT_TEMPLATES_DESIGN } from './design'
import { BOT_TEMPLATES_FINANCE } from './finance'
import { BOT_TEMPLATES_IT } from './it'
import { BOT_TEMPLATE_SOULS } from './role-souls'
import { BOT_TEMPLATES_SALES } from './sales'

export const BOT_TEMPLATES_ROLE_PACKS: readonly BotTemplate[] = [
  ...BOT_TEMPLATES_BUILDING_HVAC,
  ...BOT_TEMPLATES_SALES,
  ...BOT_TEMPLATES_DESIGN,
  ...BOT_TEMPLATES_IT,
  ...BOT_TEMPLATES_FINANCE
].map((template) => {
  const soul = BOT_TEMPLATE_SOULS[template.id]
  return soul ? { ...template, soul } : template
})

/** The template categories that are role packs, each named by the pack id a work role carries. */
export const ROLE_PACK_CATEGORIES = [
  'engineering',
  'sales',
  'design',
  'it',
  'finance'
] as const satisfies readonly BotTemplateCategory[]
