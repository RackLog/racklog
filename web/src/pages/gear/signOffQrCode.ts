// Draws QR codes with zxing-cpp's writer. Loaded only through import() when
// a sign-off link is shown: the WebAssembly is large and is not precached.

import { prepareZXingModule, writeBarcode } from 'zxing-wasm/writer'
import wasmUrl from 'zxing-wasm/writer/zxing_writer.wasm?url'

// Serve the WebAssembly file from this app, not from the library's CDN.
prepareZXingModule({
  overrides: {
    locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path),
  },
})

/** The QR code of `text` as an SVG document. Rejects when it cannot be drawn. */
export async function qrSvg(text: string): Promise<string> {
  const result = await writeBarcode(text, { format: 'QRCode', options: 'ecLevel=M' })
  if (result.error || !result.svg) throw new Error(result.error || 'no QR code')
  return result.svg
}
