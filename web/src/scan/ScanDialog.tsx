import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import {
  CameraError,
  createDecoder,
  decodePhoto,
  openCamera,
  rememberCodes,
  rememberedCodes,
  SCAN_AREA,
  startScanning,
  type Camera,
  type CameraErrorKind,
  type CodeSet,
  type Decoder,
} from '../scanner'
import { Button, buttonClass, Chip, Icon, IconButton, LoadingIndicator, Notice } from '../ui'
import { useCameraSwitch } from './cameraChoice'
import { ScanSurface } from './ScanSurface'
import { sightText, useSight } from './sight'
import { SightOverlay } from './SightOverlay'

const cameraProblem: Record<CameraErrorKind, { title: string; text: string; retry: boolean }> = {
  insecure: { title: 'Kamera nur über HTTPS', text: 'Foto des Codes geht trotzdem.', retry: false },
  denied: { title: 'Kamera nicht erlaubt', text: 'In den Browser-Einstellungen freigeben.', retry: true },
  missing: { title: 'Keine Kamera gefunden', text: 'Foto des Codes auswählen.', retry: false },
  failed: { title: 'Kamera startet nicht', text: 'Nutzt eine andere App sie?', retry: true },
}

export interface ScanDialogProps {
  onResult: (tag: string) => void
  onClose: () => void
  /** Further content at the end of the controls, e.g. a link elsewhere. */
  extra?: ReactNode
}

/**
 * Reads a QR or Data Matrix code with the camera, full screen on phones, and
 * linear barcodes too when switched on. Where the live camera is not
 * available, a photo of the code works too.
 */
export function ScanDialog({ onResult, onClose, extra }: ScanDialogProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const decoderRef = useRef<Decoder | null>(null)
  const cameraRef = useRef<Camera | null>(null)
  const onResultRef = useRef(onResult)

  const [attempt, setAttempt] = useState(0)
  // undefined: the remembered camera (or the rear one).
  const [deviceId, setDeviceId] = useState<string | undefined>(undefined)
  const [camera, setCamera] = useState<Camera | null>(null)
  const [cameraError, setCameraError] = useState<CameraErrorKind | null>(null)
  const [zoom, setZoom] = useState(1)
  const [torch, setTorch] = useState(false)
  const [photoBusy, setPhotoBusy] = useState(false)
  const [photoError, setPhotoError] = useState(false)
  const [codes, setCodes] = useState<CodeSet>(rememberedCodes)
  const { sight, onSight, clear: clearSight } = useSight(videoRef)

  useEffect(() => {
    onResultRef.current = onResult
  }, [onResult])

  // The decoder lives as long as the dialog; the photo fallback needs it too.
  useEffect(() => {
    const decoder = createDecoder()
    decoderRef.current = decoder
    return () => {
      decoder.dispose()
      decoderRef.current = null
    }
  }, [])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return

    let closed = false
    let stopScanning: (() => void) | null = null

    openCamera(video, { deviceId }).then(
      (opened) => {
        if (closed) {
          opened.stop()
          return
        }
        cameraRef.current = opened
        setCamera(opened)
        if (opened.zoom) setZoom(opened.zoom.value)
        const decoder = decoderRef.current
        if (!decoder) return
        stopScanning = startScanning(
          video,
          decoder,
          (result) => {
            navigator.vibrate?.(60)
            onResultRef.current(result.text)
          },
          { onSight },
        )
      },
      (error: unknown) => {
        if (!closed) setCameraError(error instanceof CameraError ? error.kind : 'failed')
      },
    )

    return () => {
      closed = true
      stopScanning?.()
      cameraRef.current?.stop()
      cameraRef.current = null
      clearSight()
    }
  }, [attempt, deviceId, onSight, clearSight])

  const { canSwitch, switchCamera } = useCameraSwitch(camera, (next) => {
    setCamera(null)
    setTorch(false)
    setDeviceId(next)
  })

  function retry() {
    setCameraError(null)
    setCamera(null)
    setAttempt((a) => a + 1)
  }

  function changeZoom(value: number) {
    if (!camera?.zoom) return
    const next = Math.min(camera.zoom.max, Math.max(camera.zoom.min, value))
    setZoom(next)
    void camera.setZoom(next)
  }

  function toggleTorch() {
    const on = !torch
    setTorch(on)
    void camera?.setTorch(on)
  }

  function toggleLinear() {
    const next: CodeSet = codes === '2d' ? '2d+1d' : '2d'
    setCodes(next)
    rememberCodes(next)
    decoderRef.current?.setCodes(next)
  }

  async function readPhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    // Allow choosing the same photo again.
    event.target.value = ''
    if (!file || !decoderRef.current) return

    setPhotoBusy(true)
    setPhotoError(false)
    try {
      const result = await decodePhoto(decoderRef.current, file)
      if (result) onResult(result.text)
      else setPhotoError(true)
    } catch {
      setPhotoError(true)
    } finally {
      setPhotoBusy(false)
    }
  }

  const problem = cameraError ? cameraProblem[cameraError] : null
  const zoomStep = camera?.zoom ? Math.max(camera.zoom.step, (camera.zoom.max - camera.zoom.min) / 10) : 0

  const photoButton = (
    <label
      className={`${buttonClass(problem ? 'filled' : 'tonal', problem ? 'lg' : 'md')} scanner-photo${problem ? ' is-primary' : ''}${photoBusy ? ' is-busy' : ''}`}
    >
      {photoBusy ? (
        <span className="btn-spinner" aria-hidden="true" />
      ) : (
        <Icon name={cameraError === 'missing' ? 'image' : 'photo-camera'} size={problem ? 24 : 20} />
      )}
      <span className="btn-label">
        {photoBusy
          ? 'Foto wird gelesen …'
          : cameraError === 'missing'
            ? 'Foto auswählen'
            : 'Foto aufnehmen'}
      </span>
      <input
        className="visually-hidden"
        type="file"
        accept="image/*"
        capture="environment"
        onChange={readPhoto}
        disabled={photoBusy}
      />
    </label>
  )

  return (
    <ScanSurface
      title="Code scannen"
      onClose={onClose}
      dark
      footer={
        <>
          {photoError && (
            <Notice variant="error">Kein Code auf dem Foto erkannt.</Notice>
          )}
          {camera?.zoom && (
            <div className="scanner-zoom">
              <IconButton icon="remove" label="Weniger zoomen" onClick={() => changeZoom(zoom - zoomStep)} />
              <label className="scanner-zoom-slider">
                <span className="visually-hidden">Zoom</span>
                <input
                  type="range"
                  min={camera.zoom.min}
                  max={camera.zoom.max}
                  step={camera.zoom.step}
                  value={zoom}
                  onChange={(event) => changeZoom(Number(event.target.value))}
                />
              </label>
              <IconButton icon="add" label="Mehr zoomen" onClick={() => changeZoom(zoom + zoomStep)} />
            </div>
          )}
          <div className="scanner-codes">
            <Chip
              variant="filter"
              icon="barcode"
              label="Auch Strichcodes (1D)"
              selected={codes === '2d+1d'}
              onClick={toggleLinear}
            />
          </div>
          <div className="scanner-actions">
            {canSwitch && (
              <IconButton
                icon="swap"
                label="Kamera wechseln"
                variant="tonal"
                size="lg"
                onClick={switchCamera}
              />
            )}
            {camera?.hasTorch && (
              <IconButton
                icon={torch ? 'flash-off' : 'flash-on'}
                label={torch ? 'Licht aus' : 'Licht an'}
                variant="tonal"
                size="lg"
                selected={torch}
                onClick={toggleTorch}
              />
            )}
            {problem?.retry && (
              <Button variant="tonal" size="lg" icon="refresh" onClick={retry}>
                Erneut versuchen
              </Button>
            )}
            {photoButton}
          </div>
          {extra}
        </>
      }
    >
      {problem ? (
        <div className="scanner-problem" role="alert">
          <span className="scanner-problem-icon" aria-hidden="true">
            <Icon name={cameraError === 'denied' ? 'lock' : 'photo-camera'} size={40} />
          </span>
          <h3 className="scanner-problem-title">{problem.title}</h3>
          <p className="scanner-problem-text">{problem.text}</p>
        </div>
      ) : (
        <>
          <div className="scanner-view">
            <video ref={videoRef} aria-label="Kamerabild" muted playsInline />
            <div
              className={camera ? 'scanner-frame is-live' : 'scanner-frame'}
              style={{ inset: `${((1 - SCAN_AREA) / 2) * 100}%` }}
              aria-hidden="true"
            />
            <SightOverlay sight={sight} />
            {!camera && (
              <div className="scanner-starting">
                <LoadingIndicator label="Kamera wird gestartet" contained />
              </div>
            )}
          </div>
          <p className="scanner-hint" aria-live="polite">
            {!camera ? 'Kamera startet …' : sight ? sightText[sight.kind] : 'Code in den Rahmen'}
          </p>
        </>
      )}
    </ScanSurface>
  )
}
