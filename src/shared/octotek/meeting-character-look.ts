// Which picture a colleague's call-tile character layer was made from, so a stale layer is never used.
import type { Bot } from '../bot-types'
import { botSlackIconLook } from '../bots/connectors/bot-slack-icon'
import { botRoleColor } from '../branding/octotek-bot-role'

const ROLE_HEX: Record<string, string> = {
  pink: '#ff5c8a',
  orange: '#ff8a3d',
  amber: '#e9a23b',
  green: '#2fb874',
  teal: '#1fb2a6',
  blue: '#4d8dff',
  violet: '#8b6cff',
  slate: '#7a879a'
}

/** A colleague's color in calls: its avatar color, else its role's. */
export function meetingColor(bot: Pick<Bot, 'avatarColor' | 'roleColor'>, role: string): string {
  return bot.avatarColor ?? ROLE_HEX[botRoleColor(bot, role)] ?? ROLE_HEX.pink!
}

/** Which picture a colleague's character layer was made from: its mascot look, or its upload's version. */
export function meetingCharacterLook(
  bot: Pick<Bot, 'avatar' | 'avatarColor' | 'avatarOutfit'>
): string | null {
  if (bot.avatar?.startsWith('upload:')) {
    const version = bot.avatar.slice('upload:'.length).replace(/[^\w-]/g, '')
    return version ? `upload-${version.slice(0, 100)}` : null
  }
  return botSlackIconLook(bot)
}
