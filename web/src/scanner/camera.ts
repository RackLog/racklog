// Opens the rear camera (or the one chosen last on this device) at high
// resolution and exposes zoom and torch where the device supports them.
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
  /** The device ID of the camera in use, or null when the browser does not tell. */
  deviceId: string | null
  setZoom(value: number): Promise<void>
  setTorch(on: boolean): Promise<void>
  stop(): void
}

export interface OpenCameraOptions {
  /**
   * The camera to open. Without it, the camera last chosen with
   * rememberCamera() on this device, else the rear camera.
   */
  deviceId?: string
}

const CAMERA_KEY = 'racklog.camera'

/** The camera chosen last on this device, or null. */
export function rememberedCamera(): string | null {
  try {
    return localStorage.getItem(CAMERA_KEY)
  } catch {
    return null
  }
}

/** Remembers the chosen camera on this device for the next openCamera(). */
export function rememberCamera(deviceId: string): void {
  try {
    localStorage.setItem(CAMERA_KEY, deviceId)
  } catch {
    // Storage blocked: the choice lasts until the page is closed.
  }
}

/**
 * The cameras of the device. Their labels and IDs are only complete once
 * the page was allowed to use a camera, so call it after openCamera().
 */
export async function listCameras(): Promise<MediaDeviceInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return []
  try {
    const devices = await navigator.mediaDevices.enumerateDevices()
    return devices.filter((d) => d.kind === 'videoinput' && d.deviceId !== '')
  } catch {
    return []
  }
}

/** The camera after `current` in `cameras`, wrapping around; null with fewer than two. */
export function nextCamera(cameras: MediaDeviceInfo[], current: string | null): string | null {
  if (cameras.length < 2) return null
  const index = cameras.findIndex((c) => c.deviceId === current)
  return cameras[(index + 1) % cameras.length].deviceId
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
export async function openCamera(video: HTMLVideoElement, options: OpenCameraOptions = {}): Promise<Camera> {
  if (!navigator.mediaDevices?.getUserMedia) throw new CameraError('insecure')

  // As much as the camera gives: an engraved code a few millimetres wide has
  // modules of only two pixels at 1080p, too few to read.
  const size = { width: { ideal: 3840 }, height: { ideal: 2160 } }
  const rear: MediaStreamConstraints = { audio: false, video: { facingMode: { ideal: 'environment' }, ...size } }
  const wanted = options.deviceId ?? rememberedCamera()

  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia(
      wanted ? { audio: false, video: { deviceId: { exact: wanted }, ...size } } : rear,
    )
  } catch (error) {
    // The remembered camera is gone (unplugged, or the IDs were reset):
    // fall back to the rear camera.
    const name = error instanceof DOMException ? error.name : ''
    if (!wanted || (name !== 'OverconstrainedError' && name !== 'NotFoundError')) throw toCameraError(error)
    try {
      stream = await navigator.mediaDevices.getUserMedia(rear)
    } catch (again) {
      throw toCameraError(again)
    }
  }

  const [track] = stream.getVideoTracks()
  const capabilities = (track.getCapabilities?.() ?? {}) as ExtraCapabilities
  const settings = track.getSettings() as { zoom?: number; deviceId?: string }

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
    deviceId: settings.deviceId || null,
    setZoom: (value) => apply({ zoom: value }),
    setTorch: (on) => apply({ torch: on }),
    stop() {
      for (const t of stream.getTracks()) t.stop()
      // A camera opened again meanwhile may already show in the same element.
      if (video.srcObject === stream) video.srcObject = null
    },
  }
}
