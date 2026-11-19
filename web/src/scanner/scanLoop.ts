import { grabFrame } from './frame'
import { createRepeatGuard } from './repeatGuard'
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

export interface ContinuousOptions {
  /**
   * How long a code must be out of view before the same code counts again.
   * Default 1500 ms.
   */
  goneAfterMs?: number
  /** Pause after a new code, so the result can be shown. Default 400 ms. */
  pauseAfterHitMs?: number
}

/**
 * Like startScanning, but keeps going: every new code is handed to `onCode`,
 * one after another, while the camera stays open. A code that stays in view
 * is reported once; it counts again only after it left the view (was not
 * read for `goneAfterMs`). Returns a function that stops the scanning.
 */
export function startContinuousScanning(
  video: HTMLVideoElement,
  decoder: Decoder,
  onCode: (result: ScanResult) => void,
  { goneAfterMs = 1500, pauseAfterHitMs = 400 }: ContinuousOptions = {},
): () => void {
  const canvas = document.createElement('canvas')
  const guard = createRepeatGuard({ goneAfterMs })
  let stopped = false
  let attempt = 0

  async function run() {
    while (!stopped) {
      const frame = video.readyState >= 2 ? grabFrame(video, canvas, attempt) : null
      if (!frame) {
        await wait(100)
        continue
      }

      const result = await decoder.decode(frame, { kind: 'frame', attempt }).catch(() => null)
      attempt++
      if (stopped) return
      if (result && guard.accept(result.text, Date.now())) {
        onCode(result)
        await wait(pauseAfterHitMs)
        continue
      }
      await wait(30)
    }
  }

  void run()
  return () => {
    stopped = true
  }
}
