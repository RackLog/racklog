// Image clean-up for codes that are engraved rather than printed.
//
// A laser-marked code on metal or anodized aluminium bleeds: the marked
// modules come out wider than the gaps between them, and their surface is
// grainy. Read as it is, such a code is rarely found. Thinning the bled
// color by one pixel and smoothing the grain makes it readable over a wide
// range of sizes. Which color bled depends on the marking, so the caller
// tries both.

/** The brightness of every pixel, 0 to 255. */
export function toGray(image: ImageData): Uint8ClampedArray {
  const { data } = image
  const gray = new Uint8ClampedArray(image.width * image.height)
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    // Integer form of the usual 0.299 R + 0.587 G + 0.114 B.
    gray[i] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8
  }
  return gray
}

/**
 * Thins the light areas (`thin: 'light'`) or the dark areas (`thin: 'dark'`)
 * of a gray image by one pixel, then smooths it. Returns a new image; pixels
 * at the border are thinned against their existing neighbours only.
 */
export function thinAndSmooth(
  gray: Uint8ClampedArray,
  width: number,
  height: number,
  thin: 'light' | 'dark',
): ImageData {
  const pick = thin === 'light' ? Math.min : Math.max
  const thinned = new Uint8ClampedArray(gray.length)

  // Each pixel takes the darkest (or lightest) of itself and its four
  // direct neighbours.
  for (let y = 0; y < height; y++) {
    const row = y * width
    const up = y > 0 ? row - width : row
    const down = y < height - 1 ? row + width : row
    for (let x = 0; x < width; x++) {
      const left = x > 0 ? x - 1 : x
      const right = x < width - 1 ? x + 1 : x
      thinned[row + x] = pick(
        gray[row + x],
        gray[row + left],
        gray[row + right],
        gray[up + x],
        gray[down + x],
      )
    }
  }

  // Blur with the weights 1-2-1, first along the rows, then along the columns.
  const blurred = new Uint16Array(gray.length)
  for (let y = 0; y < height; y++) {
    const row = y * width
    for (let x = 0; x < width; x++) {
      const left = x > 0 ? x - 1 : x
      const right = x < width - 1 ? x + 1 : x
      blurred[row + x] = thinned[row + left] + 2 * thinned[row + x] + thinned[row + right]
    }
  }

  const out = new ImageData(width, height)
  const pixels = out.data
  for (let y = 0; y < height; y++) {
    const row = y * width
    const up = y > 0 ? row - width : row
    const down = y < height - 1 ? row + width : row
    for (let x = 0; x < width; x++) {
      const value = (blurred[up + x] + 2 * blurred[row + x] + blurred[down + x] + 8) >> 4
      const p = (row + x) * 4
      pixels[p] = value
      pixels[p + 1] = value
      pixels[p + 2] = value
      pixels[p + 3] = 255
    }
  }
  return out
}
