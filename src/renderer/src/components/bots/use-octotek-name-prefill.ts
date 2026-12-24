import { useState } from 'react'
import type { Bot } from '../../../../shared/bot-types'
import { octotekMascotName } from '../../../../shared/branding/octotek-mascots'
import { freeBotName } from './sharing/new-bot-from-share'
import type { NewBotPicture } from './avatars/use-new-bot-picture'
import { newColleagueCharacter, type AvatarCharacter } from './octotek-avatar-character'

/** OctoTEK: until the owner types a name, the picked octopus's own name fills the field. */
export function useOctotekNamePrefill(
  typedName: string | null,
  name: string,
  picture: NewBotPicture,
  hostBots: readonly Pick<Bot, 'name'>[]
): {
  shownName: string
  /** The colleague being made, read as Generate starts, for the octopus prompt's brief. */
  brief: (purpose: string) => () => AvatarCharacter
  edited: (value: string) => string
  reset: () => void
} {
  const [nameEdited, setNameEdited] = useState(false)
  const character =
    typedName === '' && !nameEdited && !picture.shownUpload
      ? octotekMascotName(picture.avatar.replace(/^mascot:/, ''))
      : null
  // A second Pip on the same computer is suggested as "Pip 2", as a link's name is.
  const shownName = character ? freeBotName(character, hostBots) : name
  return {
    shownName,
    brief: (purpose) => () => newColleagueCharacter(shownName.trim(), purpose),
    edited: (value) => {
      setNameEdited(true)
      return value
    },
    reset: () => setNameEdited(false)
  }
}
