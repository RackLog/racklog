import type { Decoder, ScanResult } from './types'
import type { DecodeRequest, DecodeResponse } from './zxing.worker'

interface Pending {
  resolve: (result: ScanResult | null) => void
  reject: (error: Error) => void
}

/** Decoder backed by zxing-cpp in a web worker. Works in every browser. */
export function createZxingDecoder(): Decoder {
  const worker = new Worker(new URL('./zxing.worker.ts', import.meta.url), { type: 'module' })
  const pending = new Map<number, Pending>()
  let nextId = 1

  function failAll(error: Error) {
    for (const request of pending.values()) request.reject(error)
    pending.clear()
  }

  worker.addEventListener('message', (event: MessageEvent<DecodeResponse>) => {
    const { id, result, error } = event.data
    const request = pending.get(id)
    if (!request) return
    pending.delete(id)
    if (error) request.reject(new Error(error))
    else request.resolve(result)
  })
  worker.addEventListener('error', () => failAll(new Error('The scanner could not be loaded.')))

  return {
    decode(image, effort = { kind: 'photo' }) {
      return new Promise((resolve, reject) => {
        const id = nextId++
        pending.set(id, { resolve, reject })
        const request: DecodeRequest = { id, image, effort }
        // Hand the pixels over instead of copying them.
        worker.postMessage(request, [image.data.buffer])
      })
    },
    dispose() {
      worker.terminate()
      failAll(new Error('The scanner was closed.'))
    },
  }
}
