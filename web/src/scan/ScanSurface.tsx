import { useEffect, useId, useRef, type ReactNode } from 'react'
import { IconButton } from '../ui'
import { useBackdropClose } from '../ui/backdrop'
import './scan.css'

export interface ScanSurfaceProps {
  title: string
  onClose: () => void
  /** Dark, camera-style surface. */
  dark?: boolean
  children: ReactNode
  /** Controls pinned to the bottom, within thumb reach. */
  footer?: ReactNode
}

/**
 * The frame of the scan and NFC dialogs: full screen on phones, so nothing
 * else competes for attention while the user aims at a tag, and a centered
 * dialog on wide screens. Uses <dialog> for focus trapping and Escape.
 */
export function ScanSurface({ title, onClose, dark = false, children, footer }: ScanSurfaceProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const onCloseRef = useRef(onClose)
  const backdrop = useBackdropClose(() => onCloseRef.current())

  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    const dialog = ref.current
    if (!dialog || dialog.open) return
    dialog.showModal()
    return () => {
      if (dialog.open) dialog.close()
    }
  }, [])

  return (
    <dialog
      ref={ref}
      className={dark ? 'scanner is-dark' : 'scanner'}
      aria-labelledby={titleId}
      onCancel={(event) => {
        // Escape: let React decide when the dialog goes away.
        event.preventDefault()
        onCloseRef.current()
      }}
      {...backdrop}
    >
      <div className="scanner-panel">
        <header className="scanner-bar">
          <IconButton icon="close" label="Schließen" onClick={onClose} />
          <h2 id={titleId} className="scanner-title">
            {title}
          </h2>
        </header>
        <div className="scanner-body">{children}</div>
        {footer && <footer className="scanner-footer">{footer}</footer>}
      </div>
    </dialog>
  )
}
