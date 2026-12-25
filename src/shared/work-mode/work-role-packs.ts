// Which ready-made colleagues (template role pack) each work role offers. Packs are template categories
// named by the role's colleaguePack id, so the catalog and the role picker read the same list.
import {
  BOT_TEMPLATES,
  type BotTemplate,
  type BotTemplateCategory
} from '../bots/create/bot-templates'
import { readWorkRole } from './work-roles'

/** The template category a role's pack lives in; null for roles without a pack. */
export function workRolePackCategory(roleId: unknown): BotTemplateCategory | null {
  return readWorkRole(roleId)?.colleaguePack ?? null
}

/** The colleagues a role offers, in catalog order; empty for roles without a pack. */
export function workRolePackTemplates(roleId: unknown): BotTemplate[] {
  const category = workRolePackCategory(roleId)
  return category ? BOT_TEMPLATES.filter((template) => template.category === category) : []
}
