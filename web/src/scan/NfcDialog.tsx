import { useEffect, useRef, useState } from 'react'
import { readNfcTag } from '../scanner'
import { Button, Icon } from '../ui'
import { ScanSurface } from './ScanSurface'

export interface NfcDialogProps {
  onResult: (tag: string) => void
  onClose: () => void
}

/** Waits for an NFC tag and hands back its serial number. */
export function NfcDialog({ onResult, onClose }: NfcDialogProps) {
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const onResultRef = useRef(onResult)

  useEffect(() => {
    onResultRef.current = onResult
  }, [onResult])

  useEffect(() => {
    const abort = new AbortController()
    readNfcTag(abort.signal).then(
      (tag) => {
        navigator.vibrate?.(60)
        onResultRef.current(tag)
      },
      () => !abort.signal.aborted && setFailed(true),
    )
    return () => abort.abort()
  }, [attempt])

  return (
    <ScanSurface
      title="NFC-Tag lesen"
      onClose={onClose}
      footer={
        <div className="scanner-actions">
          {failed && (
            <Button
              size="lg"
              icon="refresh"
              onClick={() => {
                setFailed(false)
                setAttempt((a) => a + 1)
              }}
            >
              Erneut versuchen
            </Button>
          )}
          <Button variant="tonal" size="lg" onClick={onClose}>
            Abbrechen
          </Button>
        </div>
      }
    >
      {failed ? (
        <div className="scanner-problem" role="alert">
          <span className="scanner-problem-icon" aria-hidden="true">
            <Icon name="nfc" size={40} />
          </span>
          <h3 className="scanner-problem-title">Tag nicht gelesen</h3>
          <p className="scanner-problem-text">
            Ist NFC am Gerät eingeschaltet und für den Browser erlaubt? Dann versuch es noch einmal.
          </p>
        </div>
      ) : (
        <div className="scanner-nfc" aria-live="polite">
          <span className="scanner-nfc-waves" aria-hidden="true">
            <span />
            <span />
            <span />
            <span className="scanner-nfc-icon">
              <Icon name="nfc" size={48} />
            </span>
          </span>
          <h3 className="scanner-problem-title">Bereit zum Lesen</h3>
          <p className="scanner-problem-text">
            Halte die Rückseite des Geräts ruhig an den Tag, bis es vibriert.
          </p>
        </div>
      )}
    </ScanSurface>
  )
}
