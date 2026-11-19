import { grabFrame, scanArea } from './frame'
import { createRepeatGuard } from './repeatGuard'
import type { Decoder, Point, ScanResult } from './types'

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * A code in view of the camera, for showing the user what the scanner sees:
 * - `read`: read just now and handed on.
 * - `repeat`: read, but it is the code handed on before and still in view.
 * - `unreadable`: found but not read; closer, steadier or more light helps.
 */
export interface Sighting {
  kind: 'read' | 'repeat' | 'unreadable'
  /** The corners of the code, as fractions of the video's width and height. */
  corners: Point[]
}

export interface ScanOptions {
  /** Called for every frame with a code in view, and with null for one without. */
  onSight?: (sighting: Sighting | null) => void
}

export interface ContinuousOptions extends ScanOptions {
  /**
   * How long a code must be out of view before the same code counts again.
   * Default 1500 ms.
   */
  goneAfterMs?: number
  /** Pause after a new code, so the result can be shown. Default 400 ms. */
  pauseAfterHitMs?: number
}

/** Corners within the scanned square, as fractions of the whole video frame. */
function inVideo(video: HTMLVideoElement, corners: Point[]): Point[] {
  const area = scanArea(video)
  if (!area) return []
  return corners.map((p) => ({
    x: (area.x + p.x * area.side) / video.videoWidth,
    y: (area.y + p.y * area.side) / video.videoHeight,
  }))
}

/**
 * Decodes video frames one after another. `onCode` gets every code that
 * `accept` lets through and tells whether to go on. Returns a function that
 * stops the scanning.
 */
function scan(
  video: HTMLVideoElement,
  decoder: Decoder,
  accept: (result: ScanResult) => boolean,
  onCode: (result: ScanResult) => Promise<boolean>,
  onSight?: (sighting: Sighting | null) => void,
): () => void {
  const canvas = document.createElement('canvas')
  let stopped = false
  let attempt = 0

  async function run() {
    while (!stopped) {
      // Some browsers pause the camera image when a sound plays or the page
      // was in the background; a paused image would be read forever.
      if (video.paused && video.srcObject) void video.play().catch(() => undefined)

      // readyState 2 means the video has a current frame.
      const frame = video.readyState >= 2 ? grabFrame(video, canvas, attempt) : null
      if (!frame) {
        await wait(100)
        continue
      }

      const decoded = await decoder
        .decode(frame, { kind: 'frame', attempt })
        .catch(() => ({ result: null, unreadable: null }))
      attempt++
      if (stopped) return

      const { result, unreadable } = decoded
      if (result) {
        const fresh = accept(result)
        onSight?.({ kind: fresh ? 'read' : 'repeat', corners: inVideo(video, result.corners) })
        if (fresh && !(await onCode(result))) return
      } else {
        onSight?.(unreadable ? { kind: 'unreadable', corners: inVideo(video, unreadable) } : null)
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

/**
 * Decodes video frames one after another until a code is found, then calls
 * `onResult` once. Returns a function that stops the scanning.
 */
export function startScanning(
  video: HTMLVideoElement,
  decoder: Decoder,
  onResult: (result: ScanResult) => void,
  { onSight }: ScanOptions = {},
): () => void {
  return scan(
    video,
    decoder,
    () => true,
    async (result) => {
      onResult(result)
      return false
    },
    onSight,
  )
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
  { goneAfterMs = 1500, pauseAfterHitMs = 400, onSight }: ContinuousOptions = {},
): () => void {
  const guard = createRepeatGuard({ goneAfterMs })
  return scan(
    video,
    decoder,
    (result) => guard.accept(result.text, Date.now()),
    async (result) => {
      onCode(result)
      await wait(pauseAfterHitMs)
      return true
    },
    onSight,
  )
}
