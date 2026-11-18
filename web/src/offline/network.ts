// Whether the server can be reached right now. navigator.onLine only says
// that the device has some network, which is true on a hall's dead wifi, so
// the API client also reports every request that got through or did not.

import { useSyncExternalStore } from 'react'

let online = typeof navigator === 'undefined' ? true : navigator.onLine
const listeners = new Set<() => void>()

function set(next: boolean): void {
  if (next === online) return
  online = next
  for (const listener of listeners) listener()
}

/** Called by the API client after every request. */
export const reportReachable = (reachable: boolean): void => set(reachable)

export const isOnline = (): boolean => online

/** Calls `listener` whenever the connection comes or goes. */
export function onConnectionChange(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('offline', () => set(false))
  // "online" only means the device has a network again. Listeners try the
  // server, and the first answer confirms it.
  window.addEventListener('online', () => set(true))
}

/** Whether the server was reachable at the last attempt. */
export const useOnline = (): boolean => useSyncExternalStore(onConnectionChange, isOnline, () => true)
