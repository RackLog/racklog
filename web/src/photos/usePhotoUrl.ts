import { useEffect, useState } from 'react'
import { photoUrl } from './api'

/** Where a photo comes from: the server, or bytes still on this device. */
export type PhotoSource = { id: number } | { data: ArrayBuffer | Blob; type?: string }

// Object URLs of photos still on this device, one per stored value. They are
// few and small, and live as long as the value does.
const localUrls = new WeakMap<ArrayBuffer | Blob, string>()

function localUrl(data: ArrayBuffer | Blob, type = 'image/jpeg'): string {
  let url = localUrls.get(data)
  if (!url) {
    url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }))
    localUrls.set(data, url)
  }
  return url
}

/** An object URL for the photo; null while loading, '' when it cannot be loaded. */
export function usePhotoUrl(source: PhotoSource): string | null {
  const id = 'id' in source ? source.id : null
  const [loaded, setLoaded] = useState<{ id: number; url: string } | null>(null)
  useEffect(() => {
    if (id === null) return
    let cancelled = false
    // Server photos are cached in api.ts.
    photoUrl(id).then(
      (url) => !cancelled && setLoaded({ id, url }),
      () => !cancelled && setLoaded({ id, url: '' }),
    )
    return () => {
      cancelled = true
    }
  }, [id])
  if ('data' in source) return localUrl(source.data, source.type)
  return loaded?.id === id ? loaded.url : null
}
