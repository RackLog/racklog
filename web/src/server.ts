// Where the API lives. In the browser the app is served by the RackLog
// server itself, so requests go to "/api" of the same address. The native
// app (the Capacitor shell in /mobile) carries its own copy of the web app,
// so the user tells it once which RackLog server to talk to.

import { Capacitor } from '@capacitor/core'

const KEY = 'racklog.server'

/** Whether the app runs in the native iOS or Android shell. */
export const isNative = (): boolean => Capacitor.isNativePlatform()

function stored(): string {
  try {
    return localStorage.getItem(KEY) ?? ''
  } catch {
    return ''
  }
}

/** The address of the chosen server, like "https://racklog.example.org"; "" in the browser. */
export const serverUrl = (): string => (isNative() ? stored() : '')

/** Whether the user still has to choose a server (native app only). */
export const needsServer = (): boolean => isNative() && stored() === ''

/** The full address of an API endpoint, e.g. apiUrl('/login'). */
export const apiUrl = (path: string): string => `${serverUrl()}/api${path}`

/**
 * Tidies what a user types as a server address: adds "https://", drops a
 * trailing slash and a trailing "/api". Returns null if it is no address.
 */
export function normalizeServerUrl(input: string): string | null {
  let value = input.trim()
  if (!value) return null
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`
  try {
    const url = new URL(value)
    if (!url.hostname) return null
    const path = url.pathname.replace(/\/+$/, '').replace(/\/api$/, '')
    return `${url.protocol}//${url.host}${path}`
  } catch {
    return null
  }
}

/** Whether a RackLog server answers at the address. */
export async function isRackLogServer(url: string): Promise<boolean> {
  try {
    const res = await fetch(`${url}/api/config`)
    if (!res.ok) return false
    const config = (await res.json()) as { registration_enabled?: unknown }
    return typeof config.registration_enabled === 'boolean'
  } catch {
    return false
  }
}

export function setServerUrl(url: string): void {
  try {
    if (url) localStorage.setItem(KEY, url)
    else localStorage.removeItem(KEY)
  } catch {
    // Without storage the app asks again on the next start.
  }
}
