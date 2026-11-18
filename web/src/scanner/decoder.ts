import type { Decoder } from './types'
import { createZxingDecoder } from './zxingDecoder'

/**
 * The decoder the app uses: zxing-cpp compiled to WebAssembly, on every
 * device. The browser's own scanner (Shape Detection API) is deliberately
 * not used: it exists only in some browsers and reads different codes on
 * each, so the same tag would scan on one phone and not on another.
 */
export function createDecoder(): Decoder {
  return createZxingDecoder()
}
