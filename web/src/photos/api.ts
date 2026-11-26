// The photo endpoints. Photos come with a bearer token, which <img src>
// cannot send, so they are loaded as blobs and shown through object URLs.

import { api, request } from '../api'
import type { CheckPhoto } from '../types'

/**
 * Sends the photo of the inspection with this client ID. Safe to repeat:
 * the server keeps the first photo. Rejects with an ApiError 404 while the
 * inspection has not reached the server.
 */
export async function uploadCheckPhoto(clientId: string, photo: Blob, organizationId: number): Promise<CheckPhoto> {
  const body = new FormData()
  body.append('photo', photo, 'photo.jpg')
  const res = await request(
    `/checks/photo?client_id=${encodeURIComponent(clientId)}`,
    { method: 'POST', body },
    organizationId,
  )
  return (await res.json()) as CheckPhoto
}

/** The photos of the inspections of one piece of gear. */
export const listMaterialPhotos = (materialId: number): Promise<CheckPhoto[]> =>
  api<CheckPhoto[]>(`/materials/${materialId}/photos`)

export const deletePhoto = (id: number): Promise<void> => api<void>(`/photos/${id}`, { method: 'DELETE' })

// A photo never changes, so each is loaded once per page life.
const urls = new Map<number, Promise<string>>()

/** An object URL for the photo, for <img src>. */
export function photoUrl(id: number): Promise<string> {
  let url = urls.get(id)
  if (!url) {
    url = request(`/photos/${id}`)
      .then((res) => res.blob())
      .then((blob) => URL.createObjectURL(blob))
    // A failed load is tried again next time.
    url.catch(() => urls.delete(id))
    urls.set(id, url)
  }
  return url
}

/** Frees the photo after it was deleted. */
export function forgetPhoto(id: number): void {
  const url = urls.get(id)
  urls.delete(id)
  void url?.then(URL.revokeObjectURL, () => undefined)
}
