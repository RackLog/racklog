// Decodes images off the main thread with zxing-cpp compiled to WebAssembly.
// zxing-cpp reads inverted and rotated codes natively, which the JavaScript
// port of ZXing does not.

import { prepareZXingModule, readBarcodes, type ReaderOptions } from 'zxing-wasm/reader'
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url'
import { grayImage, sharpen, thinAndSmooth, toGray } from './enhance'
import type { CodeSet } from './codes'
import type { Decoded, Effort, Point } from './types'

// Serve the WebAssembly file from this app. The library's default is a CDN,
// which would not work offline or on a closed network.
prepareZXingModule({
  overrides: {
    locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path),
  },
})

type Formats = NonNullable<ReaderOptions['formats']>

// The codes found on PPE. Fewer formats means faster and fewer misreads.
const matrixFormats: Formats = ['QRCode', 'MicroQRCode', 'RMQRCode', 'DataMatrix']

// The linear barcodes found on labels of shops and inventory systems. The
// rarer ones (Telepen, PZN, film edges) are left out: they mostly misread.
const linearFormats: Formats = [
  'Code128',
  'Code39',
  'Code93',
  'Codabar',
  'ITF',
  'EANUPC',
  'DataBar',
]

const base: ReaderOptions = {
  formats: matrixFormats,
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
let histogram: ReaderOptions = { ...base, binarizer: 'GlobalHistogram' }
let local: ReaderOptions = { ...base, binarizer: 'LocalAverage' }
let currentCodes: CodeSet = '2d'

function applyCodes(codes: CodeSet) {
  if (codes === currentCodes) return
  currentCodes = codes
  const formats = codes === '2d+1d' ? [...matrixFormats, ...linearFormats] : matrixFormats
  histogram = { ...histogram, formats }
  local = { ...local, formats }
}

export interface DecodeRequest {
  id: number
  image: ImageData
  effort: Effort
  codes: CodeSet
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

/**
 * How long one camera frame may be looked at before the next one is fetched.
 * A frame without a readable code used to get every reading, which takes a
 * second on a phone: the scanner then saw one frame a second, and whether
 * that one was sharp was luck. Within the budget a fast device still gets
 * through all readings; a slow one does a few and moves on.
 */
const FRAME_BUDGET_MS = 90

// Where the last frame stopped among the further readings, so that every
// reading gets its turn however few fit into one frame.
let nextReading = 0

/**
 * Every frame gets the plain reading, which is what reads a clean code and
 * takes a few milliseconds. The readings of the cleaned-up versions follow
 * in turn, as many as the budget allows, continuing where the frame before
 * stopped.
 */
async function decodeFrame(image: ImageData): Promise<Decoded> {
  const started = performance.now()
  const v = versions(image)
  const plain = await read(image, histogram)
  if (plain.result) return plain

  const further = [
    () => read(v.sharp(), histogram),
    () => read(v.light(), local),
    () => read(v.sharpLight(), local),
    () => read(v.light(), histogram),
    () => read(image, local),
    () => read(v.dark(), local),
    () => read(v.sharpDark(), local),
  ]
  let unreadable = plain.unreadable
  for (let done = 0; done < further.length; done++) {
    // At least one further reading per frame, whatever the first one cost.
    if (done > 0 && performance.now() - started >= FRAME_BUDGET_MS) break
    const decoded = await further[nextReading % further.length]()
    nextReading++
    if (decoded.result) return decoded
    unreadable ??= decoded.unreadable
  }
  return { result: null, unreadable }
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
  const { id, image, effort, codes } = event.data
  applyCodes(codes)
  const reply = (response: DecodeResponse) => self.postMessage(response)

  const work = effort.kind === 'frame' ? decodeFrame(image) : decodePhoto(image)
  work.then(
    (decoded) => reply({ id, decoded }),
    (error: unknown) => reply({ id, decoded: nothing, error: String(error) }),
  )
})
