// Decodes images off the main thread with zxing-cpp compiled to WebAssembly.
// zxing-cpp reads inverted and rotated codes natively, which the JavaScript
// port of ZXing does not.

import { prepareZXingModule, readBarcodes, type ReaderOptions } from 'zxing-wasm/reader'
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url'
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

// Tried in order until one finds a code. The second pass copes better with
// uneven lighting and low contrast, e.g. laser-engraved metal.
const passes: ReaderOptions[] = [
  { ...base, binarizer: 'LocalAverage' },
  { ...base, binarizer: 'GlobalHistogram', tryDenoise: true },
]

export interface DecodeRequest {
  id: number
  image: ImageData
}

export interface DecodeResponse {
  id: number
  result: ScanResult | null
  error?: string
}

async function decode(image: ImageData): Promise<ScanResult | null> {
  for (const options of passes) {
    const hit = (await readBarcodes(image, options)).find((r) => r.isValid && r.text.trim())
    if (hit) return { text: hit.text.trim(), format: hit.format }
  }
  return null
}

self.addEventListener('message', (event: MessageEvent<DecodeRequest>) => {
  const { id, image } = event.data
  const reply = (response: DecodeResponse) => self.postMessage(response)

  decode(image).then(
    (result) => reply({ id, result }),
    (error: unknown) => reply({ id, result: null, error: String(error) }),
  )
})
