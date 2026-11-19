import { useEffect, useRef, useState } from 'react'
import {
  CameraError,
  createDecoder,
  openCamera,
  startContinuousScanning,
  type Camera,
  type CameraErrorKind,
} from '../../scanner'
import { useCameraSwitch } from '../../scan/cameraChoice'
import { sightText, useSight } from '../../scan/sight'
import { SightOverlay } from '../../scan/SightOverlay'
import { IconButton, LoadingIndicator } from '../../ui'

const problemText: Record<CameraErrorKind, string> = {
  insecure: 'Kamera nur über HTTPS',
  denied: 'Kamera nicht erlaubt',
  missing: 'Keine Kamera',
  failed: 'Kamera startet nicht',
}

export interface CameraPanelProps {
  /** Called with every new code; the same code again only after it left the view. */
  onCode: (text: string) => void
  onStop: () => void
}

/**
 * The live camera of the Multimodus. It stays open and reads one code after
 * another, instead of closing after the first like the scan dialog.
 */
export function CameraPanel({ onCode, onStop }: CameraPanelProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const onCodeRef = useRef(onCode)
  const [camera, setCamera] = useState<Camera | null>(null)
  const [problem, setProblem] = useState<CameraErrorKind | null>(null)
  const [attempt, setAttempt] = useState(0)
  // undefined: the camera remembered on this device, else the rear one.
  const [deviceId, setDeviceId] = useState<string | undefined>(undefined)
  const [torch, setTorch] = useState(false)
  const [hit, setHit] = useState(0)
  const { sight, onSight, clear: clearSight } = useSight(videoRef)

  useEffect(() => {
    onCodeRef.current = onCode
  }, [onCode])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const decoder = createDecoder()
    let closed = false
    let opened: Camera | null = null
    let stopScanning: (() => void) | null = null

    openCamera(video, { deviceId }).then(
      (cam) => {
        if (closed) {
          cam.stop()
          return
        }
        opened = cam
        setCamera(cam)
        stopScanning = startContinuousScanning(
          video,
          decoder,
          (result) => {
            setHit((h) => h + 1)
            onCodeRef.current(result.text)
          },
          { onSight },
        )
      },
      (error: unknown) => {
        if (!closed) setProblem(error instanceof CameraError ? error.kind : 'failed')
      },
    )

    return () => {
      closed = true
      stopScanning?.()
      opened?.stop()
      decoder.dispose()
      clearSight()
    }
  }, [attempt, deviceId, onSight, clearSight])

  const { canSwitch, switchCamera } = useCameraSwitch(camera, (next) => {
    setCamera(null)
    setTorch(false)
    setDeviceId(next)
  })

  if (problem) {
    return (
      <div className="multi-camera is-problem" role="alert">
        <span>{problemText[problem]}</span>
        {(problem === 'denied' || problem === 'failed') && (
          <IconButton
            icon="refresh"
            label="Erneut versuchen"
            size="sm"
            onClick={() => {
              setProblem(null)
              setCamera(null)
              setAttempt((a) => a + 1)
            }}
          />
        )}
        <IconButton icon="close" label="Kamera aus" size="sm" onClick={onStop} />
      </div>
    )
  }

  return (
    <div className="multi-camera">
      <div className="multi-camera-view">
        <video ref={videoRef} aria-label="Kamerabild, liest Codes fortlaufend" muted playsInline />
        <div
          key={hit}
          className={camera ? (hit > 0 ? 'multi-camera-frame is-live is-hit' : 'multi-camera-frame is-live') : 'multi-camera-frame'}
          aria-hidden="true"
        />
        <SightOverlay sight={sight} />
        {sight && (
          <p className={`multi-camera-sight is-${sight.kind}`} aria-live="polite">
            {sightText[sight.kind]}
          </p>
        )}
        {!camera && (
          <div className="multi-camera-starting">
            <LoadingIndicator label="Kamera wird gestartet" contained />
          </div>
        )}
        {canSwitch && (
          <IconButton
            className="multi-camera-switch"
            icon="swap"
            label="Kamera wechseln"
            variant="tonal"
            size="sm"
            onClick={switchCamera}
          />
        )}
        {camera?.hasTorch && (
          <IconButton
            className="multi-camera-torch"
            icon={torch ? 'flash-off' : 'flash-on'}
            label={torch ? 'Licht aus' : 'Licht an'}
            variant="tonal"
            size="sm"
            selected={torch}
            onClick={() => {
              const on = !torch
              setTorch(on)
              void camera.setTorch(on)
            }}
          />
        )}
      </div>
    </div>
  )
}
