import { createNativeDecoder } from './nativeDecoder'
import type { Decoder } from './types'
import { createZxingDecoder } from './zxingDecoder'

/**
 * The decoder the app uses: the browser's native scanner first where there
 * is one, because it is fastest, then zxing-cpp for everything it misses,
 * such as inverted codes.
 */
export function createDecoder(): Decoder {
  const zxing = createZxingDecoder()
  const native = createNativeDecoder()

  return {
    async decode(image) {
      const fast = await native
      if (fast) {
        const result = await fast.decode(image).catch(() => null)
        if (result) return result
      }
      return zxing.decode(image)
    },
    dispose() {
      zxing.dispose()
    },
  }
}
