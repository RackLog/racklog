import { useSyncExternalStore } from 'react'

/** Whether the media query matches; re-renders when that changes. */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query)
      list.addEventListener('change', onChange)
      return () => list.removeEventListener('change', onChange)
    },
    () => window.matchMedia(query).matches,
  )
}

/** Phones get the navigation bar, everything from 600 px the navigation rail. */
export const WIDE_QUERY = '(min-width: 600px)'
