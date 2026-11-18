// Reads the serial number of an NFC tag. In the browser that is Web NFC,
// which only Chrome on Android supports; Safari on iOS has no way to read a
// tag's serial number from a web page. In the native app the phone's own NFC
// reader is used instead (see nativeNfc.ts), also on the iPhone.

import { nativeNfcAvailable, readNativeNfcTag } from './nativeNfc'

interface NDEFReadingEvent extends Event {
  serialNumber: string
}

interface NDEFReader extends EventTarget {
  scan(options?: { signal?: AbortSignal }): Promise<void>
}

type NDEFReaderConstructor = new () => NDEFReader

const readerConstructor = (): NDEFReaderConstructor | undefined =>
  (globalThis as { NDEFReader?: NDEFReaderConstructor }).NDEFReader

export const nfcSupported = (): boolean => nativeNfcAvailable() || readerConstructor() !== undefined

/** "04:a1:b2:c3" becomes "04A1B2C3", the form tag IDs are stored in. */
export const normalizeSerialNumber = (serialNumber: string): string =>
  serialNumber.replace(/:/g, '').toUpperCase()

/**
 * Waits for an NFC tag and resolves with its serial number. Abort the signal
 * to stop waiting. Rejects when NFC is unavailable or permission is denied.
 */
export async function readNfcTag(signal: AbortSignal): Promise<string> {
  if (nativeNfcAvailable()) return readNativeNfcTag(signal)

  const Reader = readerConstructor()
  if (!Reader) throw new Error('NFC is not supported.')

  const reader = new Reader()
  await reader.scan({ signal })

  return new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
    reader.addEventListener('reading', (event) => {
      const serialNumber = (event as NDEFReadingEvent).serialNumber
      if (serialNumber) resolve(normalizeSerialNumber(serialNumber))
      else reject(new Error('The tag has no serial number.'))
    })
    reader.addEventListener('readingerror', () => reject(new Error('The tag could not be read.')))
  })
}
