// Who a colleague is, as the meetings service shows it: name, role, color, SOUL.md and picture.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { app, nativeImage } from 'electron'
import type { Bot } from '../../../shared/bot-types'
import { isUploadAvatar } from '../../../shared/bot-avatar'
import { soulDescription } from '../../../shared/bot-soul'
import { meetingCharacterLook, meetingColor } from '../../../shared/octotek/meeting-character-look'
import { botRoleLabel } from '../../../shared/branding/octotek-bot-role'
import type { AnswersMode, InvitePolicy, SpeakingMode } from '../../../shared/octotek/meetings'
import {
  botHomeFolder,
  botsRootFolder,
  localBotHomeFilesystem
} from '../../bots/workspaces/bot-home'
import { mainProcessState as state } from '../../startup/main-process-state'
import { MeetingsRequestError } from './meetings-client'
import {
  ensureAccount,
  hash,
  localBot,
  meetings,
  saveState,
  signedInAccount,
  stateFor,
  type CloudColleague
} from './meetings-session'

const AVATAR_SIZE = 512
const SOUL_MAX = 12_000

function voiceIdOf(
  settings: ColleagueMeetingSettings | undefined,
  current: CloudColleague | undefined
): string | undefined {
  return settings?.voiceId === null ? undefined : (settings?.voiceId ?? current?.voiceId)
}

// Each colleague's character layer (its picture without the background), made by a window as soon as the
// picture is set and kept per look, on disk too, then sent to the meetings service ahead of any call, so a
// joining colleague never waits for a cutout. Until one arrives, the whole picture is sent and the tile
// cuts that out.
// With it comes the colleague's still: a 1280x720 JPEG of it on its backdrop, its camera from the moment
// it joins until the live tile is up.
const characters = new Map<string, { look: string; png: Buffer }>()
const stills = new Map<string, { look: string; jpeg: Buffer }>()
const characterFile = (botId: string, look: string, still = false): string =>
  join(
    app.getPath('userData'),
    'pintella-meeting-characters',
    `${botId.replace(/[^\w-]/g, '_')}-${look}${still ? '-still.jpg' : '.png'}`
  )

/** True when `png` is this colleague's current look and new; a colleague the service knows gets it now. */
export async function setColleagueCharacter(
  botId: string,
  look: string,
  png: Buffer,
  still: Buffer | null
): Promise<boolean> {
  const bot = localBot(botId)
  if (!bot || meetingCharacterLook(bot) !== look) {
    return false
  }
  const newLayer = !(await characterOf(botId, look))?.equals(png)
  const newStill = !!still && !(await stillOf(botId, look))?.equals(still)
  if (!newLayer && !newStill) {
    return false
  }
  characters.set(botId, { look, png })
  if (still) {
    stills.set(botId, { look, jpeg: still })
  }
  const file = characterFile(botId, look)
  await mkdir(dirname(file), { recursive: true })
    .then(() =>
      Promise.all([
        writeFile(file, png),
        ...(still ? [writeFile(characterFile(botId, look, true), still)] : [])
      ])
    )
    .catch(() => {})
  void sendIfKnown(bot)
  return true
}

async function stillOf(botId: string, look: string): Promise<Buffer | null> {
  const kept = stills.get(botId)
  if (kept?.look === look) {
    return kept.jpeg
  }
  const jpeg = await readFile(characterFile(botId, look, true)).catch(() => null)
  if (jpeg) {
    stills.set(botId, { look, jpeg })
  }
  return jpeg
}

async function characterOf(botId: string, look: string): Promise<Buffer | null> {
  const kept = characters.get(botId)
  if (kept?.look === look) {
    return kept.png
  }
  const png = await readFile(characterFile(botId, look)).catch(() => null)
  if (png) {
    characters.set(botId, { look, png })
  }
  return png
}

async function colleaguePicture(bot: Bot): Promise<Buffer | null> {
  const controller = state.core.runtime?.parts.bots.records
  if (!controller) {
    return null
  }
  const look = meetingCharacterLook(bot)
  const stored =
    (look ? await characterOf(bot.id, look) : null) ??
    (isUploadAvatar(bot.avatar)
      ? await controller.readAvatarImage(bot.id).catch(() => null)
      : ((await controller.slackIcons.read(bot.id).catch(() => null))?.png ?? null))
  if (!stored) {
    return null
  }
  const image = nativeImage.createFromBuffer(stored)
  const { width, height } = image.getSize()
  if (image.isEmpty()) {
    return null
  }
  return width <= AVATAR_SIZE && height <= AVATAR_SIZE
    ? stored
    : image.resize({ width: AVATAR_SIZE, height: AVATAR_SIZE, quality: 'best' }).toPNG()
}

export type ColleagueMeetingSettings = {
  invitePolicy?: InvitePolicy
  joinMessage?: string
  /** null goes back to the voice the service picks. */
  voiceId?: string | null
  speaking?: SpeakingMode
  answers?: AnswersMode
}

/** Sends a colleague's look and words to the service when they changed since the last send. */
export async function pushColleague(
  bot: Bot,
  settings?: ColleagueMeetingSettings,
  current?: CloudColleague
): Promise<CloudColleague> {
  const account = await signedInAccount()
  if (!account) {
    throw new MeetingsRequestError(401, 'signed_out')
  }
  const record = await stateFor(account)
  await ensureAccount(account)
  const soul =
    (await localBotHomeFilesystem.readText(
      join(botHomeFolder(bot, botsRootFolder()), 'SOUL.md')
    )) ?? ''
  const role = botRoleLabel(bot, soul ? soulDescription(soul) : null) ?? ''
  const profile = {
    name: bot.name,
    role,
    soul: soul.slice(0, SOUL_MAX),
    color: meetingColor(bot, role),
    invitePolicy: settings?.invitePolicy ?? current?.invitePolicy ?? 'me',
    ...((settings?.joinMessage ?? current?.joinMessage)
      ? { joinMessage: settings?.joinMessage ?? current?.joinMessage }
      : {}),
    language: (app.getLocale() || 'en').split('-')[0] || 'en',
    ...(voiceIdOf(settings, current) ? { voiceId: voiceIdOf(settings, current) } : {}),
    speaking: settings?.speaking ?? current?.speaking ?? 'addressed',
    answers: settings?.answers ?? current?.answers ?? 'owner'
  }
  let saved = current
  const profileHash = hash(profile)
  if (!current || record.profiles[bot.id] !== profileHash || settings) {
    saved = await meetings().call<CloudColleague>(
      'PUT',
      `/v1/meetings/colleagues/${encodeURIComponent(bot.id)}`,
      profile
    )
    record.profiles[bot.id] = profileHash
  }
  const picture = await colleaguePicture(bot)
  const pictureHash = picture ? hash(picture) : ''
  if (picture && (record.pictures[bot.id] !== pictureHash || !saved?.avatarRev)) {
    saved = await meetings().call<CloudColleague>(
      'PUT',
      `/v1/meetings/colleagues/${encodeURIComponent(bot.id)}/avatar`,
      new Uint8Array(picture)
    )
    record.pictures[bot.id] = pictureHash
  }
  const look = meetingCharacterLook(bot)
  const still = look ? await stillOf(bot.id, look) : null
  const stillKey = `still:${bot.id}`
  if (still && record.pictures[stillKey] !== hash(still)) {
    await meetings().call(
      'PUT',
      `/v1/meetings/colleagues/${encodeURIComponent(bot.id)}/still`,
      new Uint8Array(still)
    )
    record.pictures[stillKey] = hash(still)
  }
  await saveState()
  return saved!
}

// A colleague already on the meetings service gets its new layer right away, not at its next call.
async function sendIfKnown(bot: Bot): Promise<void> {
  const account = await signedInAccount().catch(() => null)
  if (account && (await stateFor(account)).profiles[bot.id]) {
    await pushColleague(bot).catch(() => {})
  }
}
