import { useEffect, useId, useRef, type ReactNode } from 'react'

export interface ModalProps {
  open: boolean
  title: string
  /** Called on Escape, on a click outside, and on the close button. */
  onClose: () => void
  children: ReactNode
  /** Buttons at the bottom, usually cancel and the main action. */
  footer?: ReactNode
}

/**
 * A dialog on top of the page. It uses the browser's own <dialog>, which
 * traps the focus, closes on Escape and returns the focus afterwards.
 */
export function Modal({ open, title, onClose, children, footer }: ModalProps) {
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
      className="modal"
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
          <header className="modal-header">
            <h2 id={titleId}>{title}</h2>
            <button type="button" className="modal-close" aria-label="Schließen" onClick={onClose}>
              ×
            </button>
          </header>
          <div className="modal-content">{children}</div>
          {footer && <footer className="modal-footer">{footer}</footer>}
        </div>
      )}
    </dialog>
  )
}
