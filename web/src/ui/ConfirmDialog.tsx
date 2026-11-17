import type { ReactNode } from 'react'
import { Button } from './Button'
import { Modal } from './Modal'
import { Notice } from './Notice'

export interface ConfirmDialogProps {
  open: boolean
  title: string
  /** What will happen, in a sentence or two. */
  children: ReactNode
  /** Label of the confirming button, e.g. "Löschen". */
  confirmLabel: string
  cancelLabel?: string
  /** Use for actions that delete or cannot be undone. */
  danger?: boolean
  busy?: boolean
  /** Shown when the action failed, so the dialog can stay open. */
  error?: string | null
  onConfirm: () => void
  onCancel: () => void
}

export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  cancelLabel = 'Abbrechen',
  danger = false,
  busy = false,
  error,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <Modal
      open={open}
      title={title}
      onClose={onCancel}
      footer={
        <>
          <Button variant="text" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button variant={danger ? 'error' : 'filled'} onClick={onConfirm} busy={busy}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p className="confirm-text">{children}</p>
      {error && <Notice variant="error">{error}</Notice>}
    </Modal>
  )
}
