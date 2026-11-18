// Decodes images off the main thread with zxing-cpp compiled to WebAssembly.
// zxing-cpp reads inverted and rotated codes natively, which the JavaScript
// port of ZXing does not.

import { prepareZXingModule, readBarcodes, type ReaderOptions } from 'zxing-wasm/reader'
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url'
import { thinAndSmooth, toGray } from './enhance'
import type { ScanResult } from './types'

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

// Tried in order until one finds a code. Engraved codes need the image
// cleaned up first (see enhance.ts); the last pass copes better with uneven
// lighting and low contrast.
const plain: ReaderOptions = { ...base, binarizer: 'LocalAverage' }
const lowContrast: ReaderOptions = { ...base, binarizer: 'GlobalHistogram', tryDenoise: true }

export interface DecodeRequest {
  id: number
  image: ImageData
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

async function decode(image: ImageData): Promise<ScanResult | null> {
  const printed = await read(image, plain)
  if (printed) return printed

  // Light marking on dark gear is the common engraving, so it comes first.
  const gray = toGray(image)
  for (const thin of ['light', 'dark'] as const) {
    const engraved = await read(thinAndSmooth(gray, image.width, image.height, thin), plain)
    if (engraved) return engraved
  }

  return read(image, lowContrast)
}

self.addEventListener('message', (event: MessageEvent<DecodeRequest>) => {
  const { id, image } = event.data
  const reply = (response: DecodeResponse) => self.postMessage(response)

  decode(image).then(
    (result) => reply({ id, result }),
    (error: unknown) => reply({ id, result: null, error: String(error) }),
  )
})
