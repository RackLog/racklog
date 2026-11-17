import { createContext, useContext } from 'react'

export interface SnackbarMessage {
  text: string
  /** A single short action, e.g. "Rückgängig". */
  action?: { label: string; onClick: () => void }
  /** Milliseconds until it hides; defaults to 4000, longer with an action. */
  duration?: number
}

export interface SnackbarApi {
  /** Shows a message; a newer one replaces the current one. */
  show: (message: SnackbarMessage | string) => void
}

export const SnackbarContext = createContext<SnackbarApi | null>(null)

/** Short feedback at the bottom of the screen. Needs a SnackbarProvider above. */
export function useSnackbar(): SnackbarApi {
  const api = useContext(SnackbarContext)
  if (!api) throw new Error('useSnackbar must be used inside a SnackbarProvider')
  return api
}
