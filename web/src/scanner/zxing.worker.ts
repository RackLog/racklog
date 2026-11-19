// Decodes images off the main thread with zxing-cpp compiled to WebAssembly.
// zxing-cpp reads inverted and rotated codes natively, which the JavaScript
// port of ZXing does not.

import { prepareZXingModule, readBarcodes, type ReaderOptions } from 'zxing-wasm/reader'
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url'
import { grayImage, sharpen, thinAndSmooth, toGray } from './enhance'
import type { Decoded, Effort, Point } from './types'

// Serve the WebAssembly file from this app. The library's default is a CDN,
// which would not work offline or on a closed network.
prepareZXingModule({
  overrides: {
    locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path),
  },
})

const base: ReaderOptions = {
  // The codes found on PPE. Fewer formats means faster and fewer misreads.
  formats: ['QRCode', 'MicroQRCode', 'RMQRCode', 'DataMatrix'],
  tryHarder: true,
  tryRotate: true,
  tryInvert: true,
  // The caller already tries several sizes (see frame.ts).
  tryDownscale: false,
  maxNumberOfSymbols: 1,
  // A code that was found but not read is reported too, so the UI can show it.
  returnErrors: true,
}

// The two ways the reader separates light from dark. "histogram" uses one
// threshold for the whole image and is what reads small or slightly blurred
// codes; "local" adapts to its surroundings and copes with uneven lighting.
const histogram: ReaderOptions = { ...base, binarizer: 'GlobalHistogram' }
const local: ReaderOptions = { ...base, binarizer: 'LocalAverage' }

export interface DecodeRequest {
  id: number
  image: ImageData
  effort: Effort
}

export interface DecodeResponse {
  id: number
  decoded: Decoded
  error?: string
}

const nothing: Decoded = { result: null, unreadable: null }

async function read(image: ImageData, options: ReaderOptions): Promise<Decoded> {
  const found = await readBarcodes(image, options)
  const corners = (r: (typeof found)[number]): Point[] =>
    [r.position.topLeft, r.position.topRight, r.position.bottomRight, r.position.bottomLeft].map((p) => ({
      x: p.x / image.width,
      y: p.y / image.height,
    }))

  const hit = found.find((r) => r.isValid && r.text.trim())
  if (hit) return { result: { text: hit.text.trim(), format: hit.format, corners: corners(hit) }, unreadable: null }
  const seen = found.find((r) => !r.isValid)
  return { result: null, unreadable: seen ? corners(seen) : null }
}

/**
 * Reads the image in the given ways, one after another, until a code is
 * read. Otherwise remembers where a code was seen but not read.
 */
async function readFirst(looks: Array<() => Promise<Decoded>>): Promise<Decoded> {
  let unreadable: Point[] | null = null
  for (const look of looks) {
    const decoded = await look()
    if (decoded.result) return decoded
    unreadable ??= decoded.unreadable
  }
  return { result: null, unreadable }
}

/**
 * The cleaned-up versions of an image (see enhance.ts), each computed only
 * when a reading gets that far.
 */
function versions(image: ImageData) {
  const { width, height } = image
  const lazy = <T>(make: () => T) => {
    let made: T | undefined
    return () => (made ??= make())
  }
  const gray = lazy(() => toGray(image))
  const sharpGray = lazy(() => sharpen(gray(), width, height))
  return {
    /** Light areas thinned: light marking on dark gear, the common engraving. */
    light: lazy(() => thinAndSmooth(gray(), width, height, 'light')),
    /** Dark areas thinned: dark marking on light gear. */
    dark: lazy(() => thinAndSmooth(gray(), width, height, 'dark')),
    /** Sharpened: codes that are small or slightly out of focus. */
    sharp: lazy(() => grayImage(sharpGray(), width, height)),
    sharpLight: lazy(() => thinAndSmooth(sharpGray(), width, height, 'light')),
    sharpDark: lazy(() => thinAndSmooth(sharpGray(), width, height, 'dark')),
  }
}

// Every reading takes a few milliseconds, so a frame gets all that matter,
// the ones that read most often first. Dark marking on light gear is rarer
// and gets every other frame.
function decodeFrame(image: ImageData, attempt: number): Promise<Decoded> {
  const v = versions(image)
  const looks = [
    () => read(image, histogram),
    () => read(v.sharp(), histogram),
    () => read(v.light(), local),
    () => read(v.sharpLight(), local),
    () => read(v.light(), histogram),
    () => read(image, local),
  ]
  if (attempt % 2 === 1) looks.push(() => read(v.dark(), local), () => read(v.sharpDark(), local))
  return readFirst(looks)
}

function decodePhoto(image: ImageData): Promise<Decoded> {
  const v = versions(image)
  return readFirst([
    () => read(image, histogram),
    () => read(image, local),
    () => read(v.light(), local),
    () => read(v.light(), histogram),
    () => read(v.sharp(), histogram),
    () => read(v.sharp(), local),
    () => read(v.sharpLight(), local),
    () => read(v.sharpLight(), histogram),
    () => read(v.dark(), local),
    () => read(v.dark(), histogram),
    () => read(v.sharpDark(), local),
    () => read(image, { ...histogram, tryDenoise: true }),
  ])
}

self.addEventListener('message', (event: MessageEvent<DecodeRequest>) => {
  const { id, image, effort } = event.data
  const reply = (response: DecodeResponse) => self.postMessage(response)

  const work = effort.kind === 'frame' ? decodeFrame(image, effort.attempt) : decodePhoto(image)
  work.then(
    (decoded) => reply({ id, decoded }),
    (error: unknown) => reply({ id, decoded: nothing, error: String(error) }),
  )
})
