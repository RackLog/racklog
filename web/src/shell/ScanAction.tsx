import { useState } from 'react'
import { createPortal } from 'react-dom'
import { findMaterialByTag, findStoredMaterialByTag, OfflineError } from '../api'
import { isOnline } from '../offline/network'
import { link, navigate } from '../route'
import { NfcDialog } from '../scan/NfcDialog'
import { ScanDialog } from '../scan/ScanDialog'
import { nfcSupported } from '../scanner'
import { useSession } from '../session'
import { Button, Fab, Menu, useSnackbar } from '../ui'

export interface ScanActionProps {
  /** extended: FAB with label for phones. compact: icon only, for the rail. */
  variant: 'extended' | 'compact'
}

/**
 * The "Scannen" FAB. It reads a code (or an NFC tag where the browser can)
 * and opens that piece of gear. An unknown tag opens the form for new gear
 * for those who may create it; everyone else gets a short note.
 */
export function ScanAction({ variant }: ScanActionProps) {
  const { can, path } = useSession()
  const snackbar = useSnackbar()
  const [mode, setMode] = useState<'camera' | 'nfc' | null>(null)
  const withNfc = nfcSupported()

  async function open(tag: string) {
    setMode(null)
    // The gear list on the device answers at once: open the page from it and
    // let the server confirm meanwhile. On a weak connection the server's
    // answer is what a scan used to wait for.
    const stored = await findStoredMaterialByTag(tag)
    if (stored) {
      navigate(path(`/material/${stored.id}`))
      void findMaterialByTag(tag).then(
        (match) => {
          // The tag moved to other gear since the list was stored.
          if (match && match.id !== stored.id) navigate(path(`/material/${match.id}`), { replace: true })
        },
        () => undefined,
      )
      return
    }
    try {
      const match = await findMaterialByTag(tag)
      if (match) navigate(path(`/material/${match.id}`))
      else if (!isOnline()) {
        // The stored list may be older than the tag, and new gear needs the server.
        snackbar.show(`„${tag}“ ist auf diesem Gerät nicht bekannt. Neues Material lässt sich nur mit Verbindung anlegen.`)
      } else if (can('inspector')) navigate(`${path('/material')}?neu=${encodeURIComponent(tag)}`)
      else snackbar.show(`Zu „${tag}“ gibt es in dieser Organisation kein Material.`)
    } catch (err) {
      snackbar.show(
        err instanceof OfflineError
          ? 'Keine Verbindung, und das Material dieser Organisation ist noch nicht auf diesem Gerät.'
          : 'Das Material konnte nicht gesucht werden.',
      )
    }
  }

  // Many pieces in a row are faster in the Multimodus; the dialog says where it is.
  const multiLink = can('inspector') ? (
    <Button
      variant="text"
      icon="bolt"
      href={link(path('/multi'))}
      onClick={() => setMode(null)}
      className="scanner-multi"
    >
      Viele Teile? Multimodus
    </Button>
  ) : undefined

  const fabProps = {
    icon: 'qr-code-scanner' as const,
    label: 'Scannen',
    extended: variant === 'extended',
    className: variant === 'extended' ? 'app-fab' : undefined,
  }

  return (
    <>
      {withNfc ? (
        <Menu
          label="Scannen"
          align={variant === 'extended' ? 'end' : 'start'}
          items={[
            { key: 'code', label: 'Code scannen', icon: 'qr-code-scanner', onSelect: () => setMode('camera') },
            { key: 'nfc', label: 'NFC-Tag lesen', icon: 'nfc', onSelect: () => setMode('nfc') },
            ...(can('inspector')
              ? [
                  'divider' as const,
                  {
                    key: 'multi',
                    label: 'Multimodus',
                    supporting: 'Viele Teile nacheinander',
                    icon: 'bolt' as const,
                    href: link(path('/multi')),
                  },
                ]
              : []),
          ]}
          trigger={(props) => <Fab {...fabProps} {...props} />}
        />
      ) : (
        <Fab {...fabProps} onClick={() => setMode('camera')} />
      )}
      {mode === 'camera' &&
        createPortal(
          <ScanDialog
            onResult={(tag) => void open(tag)}
            onClose={() => setMode(null)}
            extra={multiLink}
          />,
          document.body,
        )}
      {mode === 'nfc' &&
        createPortal(
          <NfcDialog onResult={(tag) => void open(tag)} onClose={() => setMode(null)} />,
          document.body,
        )}
    </>
  )
}
