import { ConfirmDialog } from '../../ui'

export interface DiscardPromptProps {
  open: boolean
  onDiscard: () => void
  onKeep: () => void
}

/** "Änderungen verwerfen?" with Verwerfen and Weiter bearbeiten. */
export function DiscardPrompt({ open, onDiscard, onKeep }: DiscardPromptProps) {
  return (
    <ConfirmDialog
      open={open}
      title="Änderungen verwerfen?"
      confirmLabel="Verwerfen"
      cancelLabel="Weiter bearbeiten"
      danger
      onConfirm={onDiscard}
      onCancel={onKeep}
    >
      Deine Eingaben gehen verloren.
    </ConfirmDialog>
  )
}
