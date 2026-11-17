import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { nfcSupported, readNfcTag } from '../scanner'
import { Button, Modal, Notice, type ButtonSize } from '../ui'
import { ScanDialog } from './ScanDialog'

export interface TagScanButtonsProps {
  /** Called with the tag ID that was scanned or read. */
  onTag: (tag: string) => void
  size?: ButtonSize
}

/**
 * Buttons to get a tag ID without typing: "Scannen" for QR and Data Matrix
 * codes, and "NFC" on devices that can read NFC tags from the browser.
 */
export function TagScanButtons({ onTag, size = 'md' }: TagScanButtonsProps) {
  const [mode, setMode] = useState<'camera' | 'nfc' | null>(null)

  function finish(tag: string) {
    setMode(null)
    onTag(tag)
  }

  return (
    <>
      <Button variant="secondary" size={size} onClick={() => setMode('camera')}>
        Scannen
      </Button>
      {nfcSupported() && (
        <Button variant="secondary" size={size} onClick={() => setMode('nfc')}>
          NFC
        </Button>
      )}

      {/* Rendered at the top of the page so the dialogs are not nested inside
          a form that happens to contain these buttons. */}
      {mode === 'camera' &&
        createPortal(
          <ScanDialog onResult={finish} onClose={() => setMode(null)} />,
          document.body,
        )}
      {mode === 'nfc' &&
        createPortal(<NfcDialog onResult={finish} onClose={() => setMode(null)} />, document.body)}
    </>
  )
}

interface NfcDialogProps {
  onResult: (tag: string) => void
  onClose: () => void
}

function NfcDialog({ onResult, onClose }: NfcDialogProps) {
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const abort = new AbortController()
    readNfcTag(abort.signal).then(
      (tag) => {
        navigator.vibrate?.(60)
        onResult(tag)
      },
      () => !abort.signal.aborted && setFailed(true),
    )
    return () => abort.abort()
    // Start reading once when the dialog opens.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <Modal
      open
      title="NFC-Tag lesen"
      onClose={onClose}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Abbrechen
        </Button>
      }
    >
      {failed ? (
        <Notice variant="error">
          Der Tag konnte nicht gelesen werden. Ist NFC am Gerät eingeschaltet und für den Browser
          erlaubt?
        </Notice>
      ) : (
        <p>Halte die Rückseite des Geräts an den NFC-Tag.</p>
      )}
    </Modal>
  )
}
