// Asks before unsaved input is thrown away: when a form dialog is closed
// (close button, backdrop, Escape, Abbrechen) and when a page with input is
// left through a link. Nothing is asked while nothing was changed.

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { DiscardPrompt } from './DiscardPrompt'

export interface DiscardGuard {
  /** Use as onClose of the dialog and for its cancel button. */
  requestClose: () => void
  /** Use as ref of any element inside the dialog, e.g. the form. */
  attach: (element: HTMLFormElement | null) => void
  /** Render inside the dialog. */
  prompt: ReactNode
}

/** For a form in a Modal: closing with changes asks first. */
export function useDiscardGuard(dirty: boolean, close: () => void): DiscardGuard {
  const [asking, setAsking] = useState(false)
  const [anchor, anchorRef] = useState<HTMLFormElement | null>(null)
  const dirtyRef = useRef(dirty)
  useEffect(() => {
    dirtyRef.current = dirty
  }, [dirty])

  const requestClose = useCallback(() => {
    if (dirtyRef.current) setAsking(true)
    else close()
  }, [close])

  // Escape closes a <dialog> before React hears of it; while there are
  // changes, the browser is told not to.
  useEffect(() => {
    const dialog = anchor?.closest('dialog')
    if (!dialog) return
    const onCancel = (event: Event) => {
      if (event.target !== dialog || !dirtyRef.current) return
      event.preventDefault()
      setAsking(true)
    }
    dialog.addEventListener('cancel', onCancel)
    return () => dialog.removeEventListener('cancel', onCancel)
  }, [anchor])

  return {
    requestClose,
    attach: anchorRef,
    prompt: (
      <DiscardPrompt
        open={asking}
        onDiscard={() => {
          setAsking(false)
          close()
        }}
        onKeep={() => setAsking(false)}
      />
    ),
  }
}

/**
 * For a page with input: following a link elsewhere asks first, and the
 * browser asks before a reload or closing the tab. Returns the prompt to
 * render. The browser's back button is not intercepted.
 */
export function useLeaveGuard(dirty: boolean): ReactNode {
  const [target, setTarget] = useState<string | null>(null)

  useEffect(() => {
    if (!dirty) return
    function onClick(event: MouseEvent) {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      const anchor = (event.target as Element | null)?.closest?.('a[href]')
      if (!(anchor instanceof HTMLAnchorElement) || anchor.target === '_blank') return
      const href = anchor.getAttribute('href') ?? ''
      if (!href.startsWith('#') || href === window.location.hash) return
      event.preventDefault()
      setTarget(href)
    }
    function onUnload(event: BeforeUnloadEvent) {
      event.preventDefault()
    }
    document.addEventListener('click', onClick, true)
    window.addEventListener('beforeunload', onUnload)
    return () => {
      document.removeEventListener('click', onClick, true)
      window.removeEventListener('beforeunload', onUnload)
    }
  }, [dirty])

  return (
    <DiscardPrompt
      open={target !== null}
      onDiscard={() => {
        const next = target
        setTarget(null)
        if (next) window.location.hash = next
      }}
      onKeep={() => setTarget(null)}
    />
  )
}
