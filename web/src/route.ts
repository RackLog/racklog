// Minimal routing through the URL hash, e.g. #/material/12. It needs no
// server support, and the browser's back button works.

import { useSyncExternalStore } from 'react'

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

const currentPath = (): string => window.location.hash.replace(/^#/, '') || '/'

/** The current path, e.g. "/material/12". Re-renders when it changes. */
export function useRoute(): string {
  return useSyncExternalStore(subscribe, currentPath)
}

export function navigate(path: string): void {
  window.location.hash = path
}

/** Turns a path into a link target: href={link('/material')}. */
export const link = (path: string): string => `#${path}`
