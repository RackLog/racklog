// Remembers the last organization on this device, for "#/" and old links.
// Purely a convenience: the app works without it, e.g. in a private window.

const KEY = 'racklog.organization'

export function lastOrganization(): number | null {
  try {
    const value = Number(localStorage.getItem(KEY))
    return Number.isInteger(value) && value > 0 ? value : null
  } catch {
    return null
  }
}

export function rememberOrganization(id: number): void {
  try {
    localStorage.setItem(KEY, String(id))
  } catch {
    // Storage is unavailable, nothing to do.
  }
}
