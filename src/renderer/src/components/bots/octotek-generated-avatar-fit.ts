// OctoTEK: a generated octopus, before the usual square crop, gets no background and the built-in
// octopi's size and centering. Anything that fails leaves the picture as it came.
import { BOT_AVATAR_SIZE } from '../../../../shared/bot-avatar'
import { avatarPngFromBlob } from './avatars/bot-avatar-intake'
import {
  clearFaintHaze,
  clearFlatBackground,
  hasTransparentCorners,
  octopusPlacement,
  solidBounds
} from '../../../../shared/avatar-generation/octotek-avatar-fit'

function canvas2d(): CanvasRenderingContext2D | null {
  const canvas = document.createElement('canvas')
  canvas.width = BOT_AVATAR_SIZE
  canvas.height = BOT_AVATAR_SIZE
  return canvas.getContext('2d', { willReadFrequently: true })
}

function release(context: CanvasRenderingContext2D): void {
  context.canvas.width = 0
  context.canvas.height = 0
}

export async function fitGeneratedOctopus(image: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(image).catch(() => null)
  if (!bitmap) {
    return image
  }
  const source = canvas2d()
  const target = canvas2d()
  try {
    if (!source || !target) {
      return image
    }
    // The same centered square crop the upload path makes.
    const side = Math.min(bitmap.width, bitmap.height)
    source.drawImage(
      bitmap,
      (bitmap.width - side) / 2,
      (bitmap.height - side) / 2,
      side,
      side,
      0,
      0,
      BOT_AVATAR_SIZE,
      BOT_AVATAR_SIZE
    )
    const pixels = source.getImageData(0, 0, BOT_AVATAR_SIZE, BOT_AVATAR_SIZE)
    const cleared = clearFlatBackground(pixels.data, BOT_AVATAR_SIZE)
    if (!cleared && !hasTransparentCorners(pixels.data, BOT_AVATAR_SIZE)) {
      // A busy background the prompt did not keep out: nothing to measure the octopus by.
      return image
    }
    clearFaintHaze(pixels.data)
    const bounds = solidBounds(pixels.data, BOT_AVATAR_SIZE)
    if (!bounds) {
      return image
    }
    source.putImageData(pixels, 0, 0)
    const { scale, x, y } = octopusPlacement(bounds, BOT_AVATAR_SIZE)
    target.imageSmoothingQuality = 'high'
    target.drawImage(source.canvas, x, y, BOT_AVATAR_SIZE * scale, BOT_AVATAR_SIZE * scale)
    const fitted = await new Promise<Blob | null>((resolve) =>
      target.canvas.toBlob(resolve, 'image/png')
    )
    return fitted ?? image
  } finally {
    bitmap.close()
    if (source) {
      release(source)
    }
    if (target) {
      release(target)
    }
  }
}

/** The picture an agent made, as the base64 PNG an upload gets, placed like the built-in octopi. */
export async function generatedAvatarPng(image: Blob): Promise<string> {
  return avatarPngFromBlob(await fitGeneratedOctopus(image))
}
