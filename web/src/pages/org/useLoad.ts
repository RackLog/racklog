import { useCallback, useEffect, useState } from 'react'

export interface Loaded<T> {
  /** undefined while the first load runs. */
  data: T | undefined
  failed: boolean
  /** Loads again; the old data stays visible meanwhile. */
  retry: () => void
}

/**
 * Runs `load` on mount and whenever `retry` is called. Results of a load that
 * was overtaken by a newer one, or that arrive after unmount, are dropped.
 * `load` must be stable (a module function or a useCallback).
 */
export function useLoad<T>(load: () => Promise<T>): Loaded<T> {
  const [data, setData] = useState<T | undefined>(undefined)
  const [failed, setFailed] = useState(false)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let cancelled = false
    load()
      .then((value) => {
        if (cancelled) return
        setData(value)
        setFailed(false)
      })
      .catch(() => !cancelled && setFailed(true))
    return () => {
      cancelled = true
    }
  }, [load, version])

  const retry = useCallback(() => {
    setFailed(false)
    setVersion((v) => v + 1)
  }, [])

  return { data, failed, retry }
}
