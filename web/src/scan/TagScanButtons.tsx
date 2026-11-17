import { useState } from 'react'
import { createPortal } from 'react-dom'
import { nfcSupported } from '../scanner'
import { Button, IconButton, type ButtonSize } from '../ui'
import { NfcDialog } from './NfcDialog'
import { ScanDialog } from './ScanDialog'

export interface TagScanButtonsProps {
  /** Called with the tag ID that was scanned or read. */
  onTag: (tag: string) => void
  size?: ButtonSize
  /** Icon-only buttons, e.g. next to a text field. */
  compact?: boolean
}

/**
 * Buttons to get a tag ID without typing: "Scannen" for QR and Data Matrix
 * codes, and "NFC" on devices that can read NFC tags from the browser.
 */
export function TagScanButtons({ onTag, size = 'md', compact = false }: TagScanButtonsProps) {
  const [mode, setMode] = useState<'camera' | 'nfc' | null>(null)

  function finish(tag: string) {
    setMode(null)
    onTag(tag)
  }

  return (
    <>
      {compact ? (
        <IconButton
          icon="qr-code-scanner"
          label="Code scannen"
          variant="tonal"
          size="lg"
          onClick={() => setMode('camera')}
        />
      ) : (
        <Button variant="tonal" size={size} icon="qr-code-scanner" onClick={() => setMode('camera')}>
          Scannen
        </Button>
      )}
      {nfcSupported() &&
        (compact ? (
          <IconButton
            icon="nfc"
            label="NFC-Tag lesen"
            variant="tonal"
            size="lg"
            onClick={() => setMode('nfc')}
          />
        ) : (
          <Button variant="tonal" size={size} icon="nfc" onClick={() => setMode('nfc')}>
            NFC
          </Button>
        ))}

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
