import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import {
  CameraError,
  createDecoder,
  imageFromFile,
  openCamera,
  SCAN_AREA,
  startScanning,
  type Camera,
  type CameraErrorKind,
  type Decoder,
} from '../scanner'
import { Button, Modal, Notice } from '../ui'

const cameraErrorText: Record<CameraErrorKind, string> = {
  insecure:
    'Die Kamera ist nur über eine sichere Verbindung (HTTPS) verfügbar. Du kannst stattdessen ein Foto des Codes aufnehmen.',
  denied:
    'Der Zugriff auf die Kamera wurde nicht erlaubt. Erlaube ihn in den Einstellungen des Browsers oder nimm ein Foto des Codes auf.',
  missing: 'An diesem Gerät wurde keine Kamera gefunden. Du kannst ein Foto des Codes auswählen.',
  failed: 'Die Kamera konnte nicht gestartet werden. Du kannst ein Foto des Codes aufnehmen.',
}

export interface ScanDialogProps {
  onResult: (tag: string) => void
  onClose: () => void
}

/**
 * Dialog that reads a QR or Data Matrix code with the camera. Where the live
 * camera is not available, a photo of the code can be used instead.
 */
export function ScanDialog({ onResult, onClose }: ScanDialogProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const decoderRef = useRef<Decoder | null>(null)
  const cameraRef = useRef<Camera | null>(null)
  const onResultRef = useRef(onResult)

  const [camera, setCamera] = useState<Camera | null>(null)
  const [cameraError, setCameraError] = useState<CameraErrorKind | null>(null)
  const [zoom, setZoom] = useState(1)
  const [torch, setTorch] = useState(false)
  const [photoBusy, setPhotoBusy] = useState(false)
  const [photoError, setPhotoError] = useState(false)

  useEffect(() => {
    onResultRef.current = onResult
  }, [onResult])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return

    const decoder = createDecoder()
    decoderRef.current = decoder
    let closed = false
    let stopScanning: (() => void) | null = null

    openCamera(video).then(
      (opened) => {
        if (closed) {
          opened.stop()
          return
        }
        cameraRef.current = opened
        setCamera(opened)
        if (opened.zoom) setZoom(opened.zoom.value)
        stopScanning = startScanning(video, decoder, (result) => {
          navigator.vibrate?.(60)
          onResultRef.current(result.text)
        })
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
      decoder.dispose()
      decoderRef.current = null
    }
  }, [])

  function changeZoom(event: ChangeEvent<HTMLInputElement>) {
    const value = Number(event.target.value)
    setZoom(value)
    void camera?.setZoom(value)
  }

  function toggleTorch() {
    const on = !torch
    setTorch(on)
    void camera?.setTorch(on)
  }

  async function readPhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    // Allow choosing the same photo again.
    event.target.value = ''
    if (!file || !decoderRef.current) return

    setPhotoBusy(true)
    setPhotoError(false)
    try {
      const result = await decoderRef.current.decode(await imageFromFile(file))
      if (result) onResult(result.text)
      else setPhotoError(true)
    } catch {
      setPhotoError(true)
    } finally {
      setPhotoBusy(false)
    }
  }

  return (
    <Modal open title="Code scannen" onClose={onClose}>
      {cameraError ? (
        <Notice variant="error">{cameraErrorText[cameraError]}</Notice>
      ) : (
        <>
          <div className="scan-view">
            <video ref={videoRef} aria-label="Kamerabild" />
            <div
              className="scan-frame"
              style={{ inset: `${((1 - SCAN_AREA) / 2) * 100}%` }}
              aria-hidden="true"
            />
          </div>
          <p className="muted">
            {camera
              ? 'Halte den Code in den Rahmen. Bei kleinen Codes Abstand halten und zoomen, statt näher heranzugehen.'
              : 'Kamera wird gestartet …'}
          </p>
        </>
      )}

      {camera?.zoom && (
        <label className="scan-zoom">
          Zoom
          <input
            type="range"
            min={camera.zoom.min}
            max={camera.zoom.max}
            step={camera.zoom.step}
            value={zoom}
            onChange={changeZoom}
          />
        </label>
      )}

      {photoError && (
        <Notice variant="error">Auf dem Foto wurde kein QR- oder Data-Matrix-Code erkannt.</Notice>
      )}

      <div className="actions">
        {camera?.hasTorch && (
          <Button variant="secondary" onClick={toggleTorch} aria-pressed={torch}>
            {torch ? 'Licht aus' : 'Licht an'}
          </Button>
        )}
        <label className={`btn btn-secondary btn-md${photoBusy ? ' is-busy' : ''}`}>
          {photoBusy ? 'Foto wird gelesen …' : 'Foto verwenden'}
          <input
            className="visually-hidden"
            type="file"
            accept="image/*"
            capture="environment"
            onChange={readPhoto}
            disabled={photoBusy}
          />
        </label>
      </div>
    </Modal>
  )
}
