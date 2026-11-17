import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { IconButton } from './IconButton'
import { SnackbarContext, type SnackbarApi, type SnackbarMessage } from './snackbarContext'

interface Current extends SnackbarMessage {
  id: number
}

let nextId = 1

/**
 * Provides useSnackbar() to everything inside and renders the messages.
 * The shell places them above the navigation bar via --snackbar-offset.
 */
export function SnackbarProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<Current | null>(null)

  const show = useCallback((message: SnackbarMessage | string) => {
    const value = typeof message === 'string' ? { text: message } : message
    setCurrent({ ...value, id: nextId++ })
  }, [])

  useEffect(() => {
    if (!current) return
    const timer = setTimeout(
      () => setCurrent((shown) => (shown?.id === current.id ? null : shown)),
      current.duration ?? (current.action ? 8000 : 4000),
    )
    return () => clearTimeout(timer)
  }, [current])

  const api = useMemo<SnackbarApi>(() => ({ show }), [show])

  return (
    <SnackbarContext.Provider value={api}>
      {children}
      {createPortal(
        <div className="snackbar-region" role="status" aria-live="polite">
          {current && (
            <div key={current.id} className="snackbar">
              <span className="snackbar-text">{current.text}</span>
              {current.action && (
                <button
                  type="button"
                  className="snackbar-action"
                  onClick={() => {
                    current.action?.onClick()
                    setCurrent(null)
                  }}
                >
                  {current.action.label}
                </button>
              )}
              <IconButton
                icon="close"
                label="Schließen"
                size="sm"
                className="snackbar-close"
                onClick={() => setCurrent(null)}
              />
            </div>
          )}
        </div>,
        document.body,
      )}
    </SnackbarContext.Provider>
  )
}
