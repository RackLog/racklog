import { useEffect, useId, useRef, type ReactNode } from 'react'
import { IconButton } from './IconButton'

export interface ModalProps {
  open: boolean
  title: string
  /** Called on Escape, on a click outside, and on the close button. */
  onClose: () => void
  children: ReactNode
  /** Buttons at the bottom, usually cancel and the main action. */
  footer?: ReactNode
  /** A wider dialog for lists and long forms (wide screens only). */
  wide?: boolean
}

/**
 * A dialog on top of the page; on phones (< 600 px) a bottom sheet. It uses
 * the browser's own <dialog>, which traps the focus, closes on Escape and
 * returns the focus afterwards.
 */
export function Modal({ open, title, onClose, children, footer, wide = false }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) {
      dialog.showModal()
      // The browser focuses the close button first. In a form, start in the
      // first field instead so the user can type right away.
      dialog.querySelector<HTMLElement>('.modal-content :is(input, select, textarea)')?.focus()
    }
    if (!open && dialog.open) dialog.close()
  }, [open])

  return (
    <dialog
      ref={ref}
      className={wide ? 'modal is-wide' : 'modal'}
      aria-labelledby={titleId}
      onClose={(e) => {
        // Ignore the closing of a dialog that is nested inside this one.
        if (open && e.target === e.currentTarget) onClose()
      }}
      onClick={(e) => {
        // The dialog element itself is only hit by clicks on the backdrop.
        if (e.target === e.currentTarget) onClose()
      }}
    >
      {open && (
        <div className="modal-panel">
          <span className="modal-handle" aria-hidden="true" />
          <header className="modal-header">
            <h2 id={titleId}>{title}</h2>
            <IconButton icon="close" label="Schließen" className="modal-close" onClick={onClose} />
          </header>
          <div className="modal-content">{children}</div>
          {footer && <footer className="modal-footer">{footer}</footer>}
        </div>
      )}
    </dialog>
  )
}
