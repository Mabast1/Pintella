// OctoTEK: who a generated octopus is for, filling the avatar prompt's character brief.
import type { AvatarCharacter } from '../../../../shared/avatar-generation/avatar-generation-contract'
import { botRoleLabel, suggestBotRole } from '../../../../shared/branding/octotek-bot-role'
import type { AvatarRequestOwner } from './avatars/avatar-generation-request-apply'

export type { AvatarCharacter }

/** A colleague not yet made: the name typed so far and the role its name and purpose suggest. */
export function newColleagueCharacter(name: string, purpose: string | null): AvatarCharacter {
  const trimmed = name.trim()
  return {
    name: trimmed || undefined,
    role: suggestBotRole(trimmed, purpose || null) ?? undefined
  }
}

export function avatarCharacterFor(owner: AvatarRequestOwner): AvatarCharacter | undefined {
  return owner.kind === 'bot'
    ? { name: owner.bot.name, role: botRoleLabel(owner.bot, null) ?? undefined }
    : owner.character
}
