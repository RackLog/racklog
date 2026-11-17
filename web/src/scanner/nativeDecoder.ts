import type { Decoder } from './types'

// The browser's built-in barcode scanner (Shape Detection API). Chrome on
// Android backs it with Google's native scanner, which is very fast. It is
// missing in Safari and Firefox, and TypeScript has no types for it.

interface DetectedBarcode {
  rawValue: string
  format: string
}

interface BarcodeDetector {
  detect(image: ImageBitmapSource): Promise<DetectedBarcode[]>
}

interface BarcodeDetectorConstructor {
  new (options?: { formats?: string[] }): BarcodeDetector
  getSupportedFormats(): Promise<string[]>
}

const WANTED = ['qr_code', 'data_matrix']

/** Resolves with null when the browser cannot read both QR and Data Matrix. */
export async function createNativeDecoder(): Promise<Decoder | null> {
  const Detector = (globalThis as { BarcodeDetector?: BarcodeDetectorConstructor }).BarcodeDetector
  if (!Detector) return null

  try {
    const supported = await Detector.getSupportedFormats()
    if (!WANTED.every((format) => supported.includes(format))) return null

    const detector = new Detector({ formats: WANTED })
    return {
      async decode(image) {
        const hit = (await detector.detect(image)).find((code) => code.rawValue.trim())
        return hit ? { text: hit.rawValue.trim(), format: hit.format } : null
      },
      dispose() {},
    }
  } catch {
    return null
  }
}
