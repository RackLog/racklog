import { useCallback, useEffect, useState } from 'react'
import { getMe } from '../api'
import type { Me } from '../types'

/** Loads the signed-in user with their organizations. */
export function useMe() {
  const [me, setMe] = useState<Me | null>(null)
  const [failed, setFailed] = useState(false)

  const reload = useCallback(async () => {
    setMe(await getMe())
    setFailed(false)
  }, [])

  useEffect(() => {
    let cancelled = false
    getMe()
      .then((loaded) => !cancelled && setMe(loaded))
      .catch(() => !cancelled && setFailed(true))
    return () => {
      cancelled = true
    }
  }, [])

  const retry = useCallback(() => {
    setFailed(false)
    reload().catch(() => setFailed(true))
  }, [reload])

  return { me, failed, reload, retry }
}
