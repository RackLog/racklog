// Opens the rear camera at high resolution and exposes zoom and torch where
// the device supports them.
//
// Resolution matters most for small codes: browsers hand out 640×480 unless
// asked for more, which leaves a 5 mm code with too few pixels per module.

export type CameraErrorKind =
  /** The page is not served over HTTPS (or localhost), so no camera API. */
  | 'insecure'
  /** The user or the browser settings denied camera access. */
  | 'denied'
  /** The device has no camera. */
  | 'missing'
  | 'failed'

export class CameraError extends Error {
  readonly kind: CameraErrorKind

  constructor(kind: CameraErrorKind) {
    super(`camera: ${kind}`)
    this.name = 'CameraError'
    this.kind = kind
  }
}

export interface ZoomRange {
  min: number
  max: number
  step: number
  value: number
}

export interface Camera {
  /** null when the device cannot zoom from the browser. */
  zoom: ZoomRange | null
  hasTorch: boolean
  setZoom(value: number): Promise<void>
  setTorch(on: boolean): Promise<void>
  stop(): void
}

// Camera controls that TypeScript's DOM types do not know yet.
interface ExtraCapabilities {
  zoom?: { min: number; max: number; step: number }
  torch?: boolean
  focusMode?: string[]
}
type ExtraConstraints = MediaTrackConstraintSet & {
  zoom?: number
  torch?: boolean
  focusMode?: string
}

function toCameraError(error: unknown): CameraError {
  const name = error instanceof DOMException ? error.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') return new CameraError('denied')
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return new CameraError('missing')
  return new CameraError('failed')
}

/** Starts the camera and shows it in the given video element. */
export async function openCamera(video: HTMLVideoElement): Promise<Camera> {
  if (!navigator.mediaDevices?.getUserMedia) throw new CameraError('insecure')

  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
      },
    })
  } catch (error) {
    throw toCameraError(error)
  }

  const [track] = stream.getVideoTracks()
  const capabilities = (track.getCapabilities?.() ?? {}) as ExtraCapabilities
  const settings = track.getSettings() as { zoom?: number }

  const apply = (constraints: ExtraConstraints) =>
    track.applyConstraints({ advanced: [constraints] }).catch(() => undefined)

  if (capabilities.focusMode?.includes('continuous')) await apply({ focusMode: 'continuous' })

  video.srcObject = stream
  // iOS only plays inline, muted video without a tap.
  video.playsInline = true
  video.muted = true
  await video.play().catch(() => undefined)

  const zoom = capabilities.zoom
  return {
    zoom:
      zoom && zoom.max > zoom.min
        ? { min: zoom.min, max: zoom.max, step: zoom.step || 0.1, value: settings.zoom ?? zoom.min }
        : null,
    hasTorch: capabilities.torch === true,
    setZoom: (value) => apply({ zoom: value }),
    setTorch: (on) => apply({ torch: on }),
    stop() {
      for (const t of stream.getTracks()) t.stop()
      video.srcObject = null
    },
  }
}
