import { grabFrame } from './frame'
import type { Decoder, ScanResult } from './types'

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Decodes video frames one after another until a code is found, then calls
 * `onResult` once. Returns a function that stops the scanning.
 */
export function startScanning(
  video: HTMLVideoElement,
  decoder: Decoder,
  onResult: (result: ScanResult) => void,
): () => void {
  const canvas = document.createElement('canvas')
  let stopped = false
  let attempt = 0

  async function run() {
    while (!stopped) {
      // readyState 2 means the video has a current frame.
      const frame = video.readyState >= 2 ? grabFrame(video, canvas, attempt) : null
      if (!frame) {
        await wait(100)
        continue
      }

      const result = await decoder.decode(frame, { kind: 'frame', attempt }).catch(() => null)
      attempt++
      if (stopped) return
      if (result) {
        onResult(result)
        return
      }
      // Let the browser paint and the camera deliver a new frame.
      await wait(30)
    }
  }

  void run()
  return () => {
    stopped = true
  }
}
