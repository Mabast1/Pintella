// Every colleague on this computer gets its character layer (its picture without the background) made as
// soon as its picture is set, and kept by the app, which sends it to the meetings service ahead of any
// call: a joining colleague never waits for a cutout. A mascot is drawn without its tile; an upload has its
// plain background cut out. One at a time, once per look per session; the app drops a layer it already has.
// With the layer goes a still: the character on its call backdrop, its camera from the moment it joins.
import { useEffect } from 'react'
import { readBots, subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'
import { encodeBase64Bytes } from '@/lib/base64-bytes'
import { BOT_AVATAR_SIZE, parseBotAvatar } from '../../../../../shared/bot-avatar'
import type { Bot } from '../../../../../shared/bot-types'
import { wornBotOutfit } from '../../../../../shared/bots/avatars/bot-avatar-outfit'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import { cutAvatarBackground } from '../../../../../shared/octotek/avatar-cutout'
import { botRoleLabel } from '../../../../../shared/branding/octotek-bot-role'
import {
  meetingCharacterLook,
  meetingColor
} from '../../../../../shared/octotek/meeting-character-look'
import { readBotUploadSrc } from '../avatars/bot-avatar-image'
import { drawBotSlackIcon } from '../connectors/bot-slack-icon-raster'

const made = new Map<string, string>()
let running = false

async function uploadCharacter(bot: Bot, version: string): Promise<string | null> {
  const src = await readBotUploadSrc(bot, version)
  if (!src) {
    return null
  }
  const image = new Image()
  image.src = src
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = BOT_AVATAR_SIZE
  try {
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) {
      return null
    }
    context.drawImage(image, 0, 0, BOT_AVATAR_SIZE, BOT_AVATAR_SIZE)
    const pixels = context.getImageData(0, 0, BOT_AVATAR_SIZE, BOT_AVATAR_SIZE)
    // A busy photo stays whole: the app then sends the picture itself.
    if (cutAvatarBackground(pixels.data, BOT_AVATAR_SIZE, BOT_AVATAR_SIZE).mode === 'whole') {
      return null
    }
    context.putImageData(pixels, 0, 0)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    return blob ? encodeBase64Bytes(new Uint8Array(await blob.arrayBuffer())) : null
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}

function characterOf(bot: Bot): Promise<string | null> {
  const parsed = parseBotAvatar(bot.avatar)
  if (parsed?.kind === 'upload') {
    return uploadCharacter(bot, parsed.version)
  }
  if (parsed?.kind !== 'mascot' || (bot.avatarOutfit && !wornBotOutfit(bot.avatarOutfit))) {
    return Promise.resolve(null)
  }
  // No tile color: the mascot's own background is clear and it has no rim.
  return drawBotSlackIcon(parsed.id, null, wornBotOutfit(bot.avatarOutfit))
}

/** `color` mixed into `base` by `share` (0..1), like CSS color-mix in srgb. */
function mix(color: string, base: string, share: number): string {
  const parse = (hex: string) => {
    const value = /^#?([\da-f]{6})$/i.exec(hex.trim())?.[1] ?? 'ff5c8a'
    return [0, 2, 4].map((at) => Number.parseInt(value.slice(at, at + 2), 16))
  }
  const [a, b] = [parse(color), parse(base)]
  const rgb = a.map((channel, index) => Math.round(channel * share + b[index]! * (1 - share)))
  return `rgb(${rgb.join(',')})`
}

const STILL_W = 1280
const STILL_H = 720

/** The colleague as its call tile shows it at rest: same backdrop, glow and shadow, as a JPEG. */
async function stillOf(png: string, color: string): Promise<string | null> {
  const image = new Image()
  image.src = `data:image/png;base64,${png}`
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = STILL_W
  canvas.height = STILL_H
  try {
    const context = canvas.getContext('2d')
    if (!context) {
      return null
    }
    context.fillStyle = mix(color, '#12121a', 0.16)
    context.fillRect(0, 0, STILL_W, STILL_H)
    context.save()
    context.translate(STILL_W / 2, STILL_H * 0.44)
    context.scale(760 / 600, 1)
    const glow = context.createRadialGradient(0, 0, 0, 0, 0, 600)
    glow.addColorStop(0, mix(color, '#181822', 0.3))
    glow.addColorStop(0.7, mix(color, '#12121a', 0.16))
    glow.addColorStop(1, mix(color, '#12121a', 0.16))
    context.fillStyle = glow
    context.fillRect(-STILL_W, -STILL_H, STILL_W * 2, STILL_H * 2)
    context.restore()
    context.save()
    context.translate(STILL_W / 2, 582)
    context.scale(1, 44 / 300)
    const shadow = context.createRadialGradient(0, 0, 0, 0, 0, 150)
    shadow.addColorStop(0, 'rgba(0,0,0,.42)')
    shadow.addColorStop(1, 'rgba(0,0,0,0)')
    context.fillStyle = shadow
    context.fillRect(-150, -150, 300, 300)
    context.restore()
    const size = 460
    context.drawImage(image, (STILL_W - size) / 2, 580 - size, size, size)
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.9)
    )
    return blob ? encodeBase64Bytes(new Uint8Array(await blob.arrayBuffer())) : null
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}

const colorOf = (bot: Bot) => meetingColor(bot, botRoleLabel(bot, null) ?? '')

async function makeAll(): Promise<void> {
  if (running) {
    return
  }
  running = true
  try {
    for (;;) {
      const bot = readBots().find(
        (entry) =>
          entry.hostId === LOCAL_EXECUTION_HOST_ID &&
          !entry.shareViewer &&
          meetingCharacterLook(entry) !== null &&
          made.get(entry.id) !== `${meetingCharacterLook(entry)}:${colorOf(entry)}`
      )
      if (!bot) {
        return
      }
      const look = meetingCharacterLook(bot)!
      const color = colorOf(bot)
      made.set(bot.id, `${look}:${color}`)
      const png = await characterOf(bot).catch(() => null)
      if (png) {
        const still = await stillOf(png, color).catch(() => null)
        await window.api.orcaProfiles
          .setMeetingCharacter(bot.id, look, png, still ?? undefined)
          .catch(() => false)
      }
    }
  } finally {
    running = false
  }
}

/** Mounted while bots are on and Pintella™ sign-in is available. */
export function MeetingCharactersPublisher(): null {
  useEffect(() => {
    void makeAll()
    return subscribeToBotChanges(() => void makeAll())
  }, [])
  return null
}
