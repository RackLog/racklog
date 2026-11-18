// NFC in the native app (the Capacitor shell in /mobile). It reads a tag's
// serial number with the phone's own NFC reader, which also works on the
// iPhone, where web pages get no NFC at all.

import { Capacitor } from '@capacitor/core'

const PLUGIN = 'CapacitorNfc'

/** Whether the app runs in the native shell and that shell has the NFC plugin. */
export const nativeNfcAvailable = (): boolean =>
  Capacitor.isNativePlatform() && Capacitor.isPluginAvailable(PLUGIN)

/** [4, 161, 178] becomes "04A1B2", the form tag IDs are stored in. */
const toTagId = (bytes: number[]): string =>
  bytes.map((byte) => (byte & 0xff).toString(16).padStart(2, '0')).join('').toUpperCase()

/**
 * Waits for an NFC tag and resolves with its serial number. Abort the signal
 * to stop waiting. On the iPhone the system shows its own sheet meanwhile.
 */
export async function readNativeNfcTag(signal: AbortSignal): Promise<string> {
  const { CapacitorNfc } = await import('@capgo/capacitor-nfc')

  const { supported } = await CapacitorNfc.isSupported()
  if (!supported) throw new Error('This device has no NFC.')

  return new Promise((resolve, reject) => {
    let finished = false
    const handles: { remove: () => Promise<void> }[] = []

    const finish = (settle: () => void) => {
      if (finished) return
      finished = true
      signal.removeEventListener('abort', onAbort)
      for (const handle of handles) void handle.remove()
      void CapacitorNfc.stopScanning().catch(() => undefined)
      settle()
    }
    const onAbort = () => finish(() => reject(new DOMException('Aborted', 'AbortError')))
    signal.addEventListener('abort', onAbort)

    const listen = async () => {
      handles.push(
        await CapacitorNfc.addListener('nfcEvent', (event) => {
          const id = event.tag?.id
          if (id && id.length > 0) finish(() => resolve(toTagId(id)))
          else finish(() => reject(new Error('The tag has no serial number.')))
        }),
        // iOS: the user closed the system sheet, or the session timed out.
        await CapacitorNfc.addListener('nfcSessionEnd', () =>
          finish(() => reject(new Error('The NFC session ended.'))),
        ),
      )
      // "tag" sessions also see tags without NDEF data, like the chips in gear.
      await CapacitorNfc.startScanning({
        iosSessionType: 'tag',
        invalidateAfterFirstRead: true,
        alertMessage: 'Halte das iPhone oben an den Tag.',
      })
    }
    listen().catch((error: unknown) => finish(() => reject(error)))
  })
}
