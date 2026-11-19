// Turns camera frames and photos into the pixels the decoder works on.

import type { Decoder, ScanResult } from './types'

/** Part of the shorter video side that is scanned, centered. */
export const SCAN_AREA = 0.6

/**
 * Each frame is decoded at a different size, in turn. A code is only found
 * when its modules are a few pixels wide: enlarging helps with small or
 * distant codes, reducing with large, grainy ones such as engravings.
 */
const FRAME_SCALES = [1, 2, 1, 1.5, 1, 0.5]
const MIN_SIZE = 480
const MAX_SIZE = 1600

/** The scanned part of a video frame, in video pixels. */
export interface ScanArea {
  x: number
  y: number
  side: number
}

export function scanArea(video: HTMLVideoElement): ScanArea | null {
  const side = Math.floor(Math.min(video.videoWidth, video.videoHeight) * SCAN_AREA)
  if (side <= 0) return null
  return { x: (video.videoWidth - side) / 2, y: (video.videoHeight - side) / 2, side }
}

function context(canvas: HTMLCanvasElement, size: number): CanvasRenderingContext2D | null {
  canvas.width = size
  canvas.height = size
  return canvas.getContext('2d', { willReadFrequently: true })
}

/**
 * Cuts the centered scan area out of the current video frame at the camera's
 * full resolution. Scaling down the whole frame instead is what makes small
 * codes unreadable. `attempt` counts the frames and picks the size.
 */
export function grabFrame(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  attempt = 0,
): ImageData | null {
  const area = scanArea(video)
  if (!area) return null
  const { x, y, side } = area

  const scale = FRAME_SCALES[attempt % FRAME_SCALES.length]
  const size = Math.round(Math.min(MAX_SIZE, Math.max(MIN_SIZE, side * scale)))
  const ctx = context(canvas, size)
  if (!ctx) return null

  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(video, x, y, side, side, 0, 0, size, size)
  return ctx.getImageData(0, 0, size, size)
}

/**
 * The sizes a photo is tried at, as the length of its longer side. A code is
 * only found when its modules are a few pixels wide, and how large the code
 * is in a photo is not known, so a photo that fails is tried larger, then
 * smaller.
 */
export const PHOTO_SIZES = [1600, 2400, 1000]

/** Reads a photo, scaled down so its longer side is at most `maxSide` pixels. */
function imageFromBitmap(bitmap: ImageBitmap, maxSide: number): ImageData {
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('No canvas available.')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  return ctx.getImageData(0, 0, canvas.width, canvas.height)
}

/** Finds a code in a photo. Resolves with null when there is none to read. */
export async function decodePhoto(decoder: Decoder, file: Blob): Promise<ScanResult | null> {
  const bitmap = await createImageBitmap(file)
  try {
    const longer = Math.max(bitmap.width, bitmap.height)
    let previous = 0
    for (const size of PHOTO_SIZES) {
      // A small photo is the same image at every size above its own.
      const side = Math.min(size, longer)
      if (side === previous) continue
      previous = side
      const { result } = await decoder.decode(imageFromBitmap(bitmap, side))
      if (result) return result
    }
    return null
  } finally {
    bitmap.close()
  }
}
