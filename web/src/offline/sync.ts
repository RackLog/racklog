// Sends the inspections that were recorded without a connection, and keeps
// the device's copy of the gear list fresh. Started once from the app shell.

import { useSyncExternalStore } from 'react'
import { ApiError, downloadGear, OfflineError, sendCheck } from '../api'
import { isOnline, onConnectionChange } from './network'
import { photosWaiting, sendPhotos } from '../photos/pending'
import { dropPending, failPending, loadOutbox, pendingChecks, type PendingCheck } from './outbox'

/** How often waiting inspections are tried again while the app is open. */
const RETRY_MS = 30_000
/** The gear list is downloaded again when the copy on the device is older. */
const GEAR_MAX_AGE_MS = 5 * 60_000

let userId: number | null = null
let syncing = false
const listeners = new Set<() => void>()
const afterSync = new Set<() => void>()

function setSyncing(next: boolean): void {
  syncing = next
  for (const listener of listeners) listener()
}

/** Whether inspections are being sent right now. */
export const useSyncing = (): boolean =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    () => syncing,
    () => false,
  )

/** Calls `listener` after inspections reached the server, to reload what shows them. */
export function onSynced(listener: () => void): () => void {
  afterSync.add(listener)
  return () => {
    afterSync.delete(listener)
  }
}

/** Why the server will not take an inspection, in the user's words. */
function refusal(error: ApiError): string {
  if (error.status === 404) return 'Das Material gibt es nicht mehr.'
  if (error.status === 403) return 'Deine Rolle erlaubt hier keine Prüfungen mehr.'
  return `Der Server hat die Prüfung abgelehnt (${error.status}).`
}

/** The inspections the signed-in user can still send. */
const sendable = (): PendingCheck[] =>
  pendingChecks().filter((check) => !check.error && check.user_id === userId)

/**
 * Sends every waiting inspection of the signed-in user, oldest first.
 * Stops at the first one the server cannot be reached for. Resolves with how
 * many arrived.
 */
export async function syncNow(): Promise<number> {
  await loadOutbox()
  if (syncing || userId === null) return 0
  if (sendable().length === 0) {
    await sendWaitingPhotos()
    return 0
  }

  setSyncing(true)
  let sent = 0
  try {
    for (const check of sendable()) {
      try {
        await sendCheck(check)
        await dropPending(check.client_id)
        sent++
      } catch (err) {
        if (err instanceof OfflineError) break
        if (!(err instanceof ApiError)) break
        // 401: the session ended, the login comes next. 409: the same
        // inspection is being stored by an earlier attempt. 5xx: the server
        // has a problem of its own. All three are worth another try later.
        if (err.status === 401 || err.status === 409 || err.status >= 500) break
        await failPending(check.client_id, refusal(err))
      }
    }
  } finally {
    setSyncing(false)
  }
  // Photos go after their inspections, which the server finds them by.
  await sendWaitingPhotos()

  if (sent > 0) {
    void downloadGear()
    for (const listener of afterSync) listener()
  }
  return sent
}

/** Sends the photos whose inspections are on the server; they never block the inspections. */
async function sendWaitingPhotos(): Promise<void> {
  if (userId === null) return
  const photosSent = await sendPhotos(userId).catch(() => 0)
  if (photosSent > 0) for (const listener of afterSync) listener()
}

let lastGearDownload = 0

/** Downloads the gear list of the current organization unless the copy is fresh. */
export function refreshGear(force = false): void {
  if (!force && Date.now() - lastGearDownload < GEAR_MAX_AGE_MS) return
  lastGearDownload = Date.now()
  void downloadGear().then((stored) => {
    if (!stored) lastGearDownload = 0
  })
}

/**
 * Starts syncing for the signed-in user: now, whenever the connection comes
 * back, when the app returns to the foreground, and every 30 seconds while
 * something waits. Returns a function that stops it.
 */
export function startSync(signedInUserId: number): () => void {
  userId = signedInUserId
  // Pages shown before the device's waiting inspections were read (right
  // after a reload) lay them over their gear once they are known.
  void loadOutbox().then(() => {
    if (pendingChecks().length > 0) for (const listener of afterSync) listener()
  }, () => {})
  void syncNow()

  const stopWatching = onConnectionChange(() => {
    if (isOnline()) void syncNow()
  })
  const timer = setInterval(() => {
    if (sendable().length > 0 || (userId !== null && photosWaiting(userId))) void syncNow()
  }, RETRY_MS)
  const onVisible = () => {
    if (document.visibilityState !== 'visible') return
    void syncNow()
    refreshGear()
  }
  document.addEventListener('visibilitychange', onVisible)

  return () => {
    userId = null
    stopWatching()
    clearInterval(timer)
    document.removeEventListener('visibilitychange', onVisible)
  }
}
