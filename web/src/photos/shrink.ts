// Photos are scaled down on the device before they are stored or sent: a
// phone camera picture has several megabytes, the history needs far less.

/** The longer side of a stored photo, in pixels. */
export const PHOTO_MAX_SIDE = 1600
const QUALITY = 0.82

async function decode(file: Blob): Promise<{ source: CanvasImageSource; width: number; height: number; done: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      // Honours the EXIF orientation of camera pictures.
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
      return { source: bitmap, width: bitmap.width, height: bitmap.height, done: () => bitmap.close() }
    } catch {
      // Fall back to an <img>, e.g. for formats the bitmap decoder does not know.
    }
  }
  const url = URL.createObjectURL(file)
  const img = new Image()
  img.src = url
  try {
    await img.decode()
  } catch (err) {
    URL.revokeObjectURL(url)
    throw err
  }
  return { source: img, width: img.naturalWidth, height: img.naturalHeight, done: () => URL.revokeObjectURL(url) }
}

/**
 * The photo as a JPEG whose longer side is at most PHOTO_MAX_SIDE pixels.
 * Rejects when the file is no image the browser can read.
 */
export async function shrinkPhoto(file: Blob): Promise<Blob> {
  const { source, width, height, done } = await decode(file)
  try {
    if (!width || !height) throw new Error('the image is empty')
    const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(width, height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(width * scale)
    canvas.height = Math.round(height * scale)
    const context = canvas.getContext('2d')
    if (!context) throw new Error('no canvas')
    // JPEG has no transparency; a transparent PNG would turn black.
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(source, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITY))
    if (!blob) throw new Error('the image could not be encoded')
    return blob
  } finally {
    done()
  }
}

/** The longer side of a stored logo, in pixels: sharp at 35 mm in print. */
export const LOGO_MAX_SIDE = 600

/**
 * The logo as a PNG whose longer side is at most LOGO_MAX_SIDE pixels,
 * transparency kept. Any image the browser can read will do, also WebP or
 * SVG, which the server does not take as they are. Rejects otherwise.
 */
export async function shrinkLogo(file: Blob): Promise<Blob> {
  const { source, width, height, done } = await decode(file)
  try {
    if (!width || !height) throw new Error('the image is empty')
    const scale = Math.min(1, LOGO_MAX_SIDE / Math.max(width, height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('no canvas')
    context.drawImage(source, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!blob) throw new Error('the image could not be encoded')
    return blob
  } finally {
    done()
  }
}
