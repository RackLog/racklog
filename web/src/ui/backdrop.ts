import { useRef, type MouseEvent, type PointerEvent } from 'react'

/**
 * Closes a <dialog> on a click on its backdrop: one that starts and ends
 * there. The dialog element itself is only hit by the backdrop, but a click
 * also lands on it when the pointer went down inside the panel and was let go
 * outside, e.g. while marking text past the edge. That must not close it.
 * Spread the result onto the <dialog>.
 */
export function useBackdropClose(onClose: () => void) {
  const pressedOnBackdrop = useRef(false)
  return {
    onPointerDown: (event: PointerEvent<HTMLDialogElement>) => {
      pressedOnBackdrop.current = event.target === event.currentTarget
    },
    onClick: (event: MouseEvent<HTMLDialogElement>) => {
      const started = pressedOnBackdrop.current
      pressedOnBackdrop.current = false
      if (started && event.target === event.currentTarget) onClose()
    },
  }
}
