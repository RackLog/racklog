// Turns camera frames and photos into the pixels the decoder works on.

/** Part of the shorter video side that is scanned, centered. */
export const SCAN_AREA = 0.6

/** Small crops are enlarged to this size so tiny codes get enough pixels. */
const MIN_SIZE = 640
/** Large crops are reduced to this size to keep decoding fast. */
const MAX_SIZE = 1200

function context(canvas: HTMLCanvasElement, size: number): CanvasRenderingContext2D | null {
  canvas.width = size
  canvas.height = size
  return canvas.getContext('2d', { willReadFrequently: true })
}

/**
 * Cuts the centered scan area out of the current video frame at the camera's
 * full resolution. Scaling down the whole frame instead is what makes small
 * codes unreadable.
 */
export function grabFrame(video: HTMLVideoElement, canvas: HTMLCanvasElement): ImageData | null {
  const side = Math.floor(Math.min(video.videoWidth, video.videoHeight) * SCAN_AREA)
  if (side <= 0) return null

  const size = Math.round(Math.min(MAX_SIZE, Math.max(MIN_SIZE, side)))
  const ctx = context(canvas, size)
  if (!ctx) return null

  const x = (video.videoWidth - side) / 2
  const y = (video.videoHeight - side) / 2
  ctx.drawImage(video, x, y, side, side, 0, 0, size, size)
  return ctx.getImageData(0, 0, size, size)
}

/** Reads a photo, scaled so its longer side is at most 1600 pixels. */
export async function imageFromFile(file: Blob): Promise<ImageData> {
  const bitmap = await createImageBitmap(file)
  try {
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('No canvas available.')
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    return ctx.getImageData(0, 0, canvas.width, canvas.height)
  } finally {
    bitmap.close()
  }
}
