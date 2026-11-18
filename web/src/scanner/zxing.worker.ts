// Decodes images off the main thread with zxing-cpp compiled to WebAssembly.
// zxing-cpp reads inverted and rotated codes natively, which the JavaScript
// port of ZXing does not.

import { prepareZXingModule, readBarcodes, type ReaderOptions } from 'zxing-wasm/reader'
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url'
import { thinAndSmooth, toGray } from './enhance'
import type { Effort, ScanResult } from './types'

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
  tryDownscale: true,
  maxNumberOfSymbols: 1,
}

// The ways an image is read. Engraved codes need the image cleaned up first
// (see enhance.ts); "lowContrast" copes better with uneven lighting.
const plain: ReaderOptions = { ...base, binarizer: 'LocalAverage' }
const lowContrast: ReaderOptions = { ...base, binarizer: 'GlobalHistogram', tryDenoise: true }

// Camera frames already arrive at changing sizes (see frame.ts), so the
// reader does not have to scale them down again. That halves the time for a
// frame without a code, which is nearly every frame.
const frame: ReaderOptions = { ...plain, tryDownscale: false }
const frameLowContrast: ReaderOptions = { ...lowContrast, tryDownscale: false }

// Besides the two readings every frame gets, every third frame gets one of
// these, in turn.
const FRAME_EXTRAS = ['dark', 'lowContrast'] as const

export interface DecodeRequest {
  id: number
  image: ImageData
  effort: Effort
}

export interface DecodeResponse {
  id: number
  result: ScanResult | null
  error?: string
}

async function read(image: ImageData, options: ReaderOptions): Promise<ScanResult | null> {
  const hit = (await readBarcodes(image, options)).find((r) => r.isValid && r.text.trim())
  return hit ? { text: hit.text.trim(), format: hit.format } : null
}

function thinned(image: ImageData, thin: 'light' | 'dark'): ImageData {
  return thinAndSmooth(toGray(image), image.width, image.height, thin)
}

async function decodeFrame(image: ImageData, attempt: number): Promise<ScanResult | null> {
  // As it is, for printed codes, and with the light areas thinned: light
  // marking on dark gear is the common engraving.
  const found = (await read(image, frame)) ?? (await read(thinned(image, 'light'), frame))
  if (found || attempt % 3 !== 2) return found

  const extra = FRAME_EXTRAS[Math.floor(attempt / 3) % FRAME_EXTRAS.length]
  return extra === 'dark' ? read(thinned(image, 'dark'), frame) : read(image, frameLowContrast)
}

async function decodePhoto(image: ImageData): Promise<ScanResult | null> {
  return (
    (await read(image, plain)) ??
    (await read(thinned(image, 'light'), plain)) ??
    (await read(thinned(image, 'dark'), plain)) ??
    (await read(image, lowContrast))
  )
}

self.addEventListener('message', (event: MessageEvent<DecodeRequest>) => {
  const { id, image, effort } = event.data
  const reply = (response: DecodeResponse) => self.postMessage(response)

  const work = effort.kind === 'frame' ? decodeFrame(image, effort.attempt) : decodePhoto(image)
  work.then(
    (result) => reply({ id, result }),
    (error: unknown) => reply({ id, result: null, error: String(error) }),
  )
})
