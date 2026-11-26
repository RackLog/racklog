// Photos that wait on this device for their inspection, or for a connection.
// A photo is stored here first and sent only after its inspection reached
// the server, because the server finds the inspection by its client ID.

import { useSyncExternalStore } from 'react'
import { ApiError, OfflineError } from '../api'
import { PHOTOS, readAll, remove, write } from '../offline/db'
import { pendingChecks } from '../offline/outbox'
import { uploadCheckPhoto } from './api'

export interface PendingPhoto {
  /** The client ID of the inspection the photo belongs to. */
  client_id: string
  user_id: number
  organization_id: number
  material_id: number
  /** The JPEG. Kept as bytes: some browsers cannot store blobs. */
  data: ArrayBuffer
  type: string
  created_at: string
  /** Answers 404 so far: the inspection is not on the server yet. */
  attempts?: number
  /** Why it will not be sent. Such a photo is not tried again. */
  error?: string
}

/** After this many 404 answers with no inspection waiting here, the photo is given up. */
const MAX_ATTEMPTS = 20

let pending: PendingPhoto[] = []
let loaded: Promise<void> | null = null
const listeners = new Set<() => void>()

function publish(next: PendingPhoto[]): void {
  pending = next
  for (const listener of listeners) listener()
}

export function loadPendingPhotos(): Promise<void> {
  loaded ??= readAll<PendingPhoto>(PHOTOS).then((stored) => {
    publish([...stored, ...pending.filter((p) => !stored.some((s) => s.client_id === p.client_id))])
  })
  return loaded
}

export const pendingPhotos = (): PendingPhoto[] => pending

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  // After a reload the photos are only on the device: read them on first use.
  void loadPendingPhotos().catch(() => {
    loaded = null
  })
  return () => {
    listeners.delete(listener)
  }
}

/** The waiting photos; re-renders when one is added, sent or given up. */
export const usePendingPhotos = (): PendingPhoto[] => useSyncExternalStore(subscribe, pendingPhotos, pendingPhotos)

async function keep(photo: PendingPhoto): Promise<void> {
  await write(PHOTOS, photo)
  publish([...pending.filter((p) => p.client_id !== photo.client_id), photo])
}

async function drop(clientId: string): Promise<void> {
  await remove(PHOTOS, clientId)
  publish(pending.filter((p) => p.client_id !== clientId))
}

/**
 * Keeps the photo of a just recorded inspection and sends it as soon as it
 * can. Resolves false when the device could not store it; the photo is then
 * tried once right away and lost if that fails.
 */
export async function attachPhoto(
  photo: Blob,
  check: { clientId: string; userId: number; organizationId: number; materialId: number },
): Promise<boolean> {
  await loadPendingPhotos()
  const entry: PendingPhoto = {
    client_id: check.clientId,
    user_id: check.userId,
    organization_id: check.organizationId,
    material_id: check.materialId,
    data: await photo.arrayBuffer(),
    type: photo.type || 'image/jpeg',
    created_at: new Date().toISOString(),
  }
  const stored = await write(PHOTOS, entry)
  publish([...pending.filter((p) => p.client_id !== entry.client_id), entry])
  void sendPhotos(check.userId)
  return stored
}

/** Gives up a waiting photo, e.g. because the user removed it. */
export const discardPendingPhoto = (clientId: string): Promise<void> => drop(clientId)

let sending: Promise<number> | null = null

/**
 * Sends the waiting photos of the user whose inspections are on the server.
 * Stops at the first one the server cannot be reached for. Resolves with
 * how many arrived.
 */
export function sendPhotos(userId: number): Promise<number> {
  sending ??= send(userId).finally(() => {
    sending = null
  })
  return sending
}

async function send(userId: number): Promise<number> {
  await loadPendingPhotos()
  let sent = 0
  for (const photo of pending.filter((p) => !p.error && p.user_id === userId)) {
    const check = pendingChecks().find((c) => c.client_id === photo.client_id)
    if (check?.error) {
      await keep({ ...photo, error: 'Die Prüfung wurde abgelehnt.' })
      continue
    }
    // Its inspection still waits on this device.
    if (check) continue
    try {
      await uploadCheckPhoto(photo.client_id, new Blob([photo.data], { type: photo.type }), photo.organization_id)
      await drop(photo.client_id)
      sent++
    } catch (err) {
      if (err instanceof OfflineError || !(err instanceof ApiError)) break
      if (err.status === 401 || err.status >= 500) break
      if (err.status === 404) {
        // The inspection may still be on its way (an addCheck that timed out
        // and got through anyway). After many tries it is not coming.
        const attempts = (photo.attempts ?? 0) + 1
        await keep(attempts >= MAX_ATTEMPTS ? { ...photo, attempts, error: 'Die Prüfung ist nicht auf dem Server.' } : { ...photo, attempts })
        continue
      }
      await keep({
        ...photo,
        error:
          err.status === 413
            ? 'Das Foto ist zu groß.'
            : err.status === 415
              ? 'Die Datei ist kein Bild.'
              : err.status === 403
                ? 'Deine Rolle erlaubt keine Fotos.'
                : `Der Server hat das Foto abgelehnt (${err.status}).`,
      })
    }
  }
  return sent
}

/** Whether a photo of the user still waits to be sent. */
export const photosWaiting = (userId: number): boolean => pending.some((p) => !p.error && p.user_id === userId)
