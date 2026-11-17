import { useEffect, useState } from 'react'
import { listMaterialTypes } from './api'
import type { MaterialType } from './types'

/** Returns the value once it has stopped changing for `delayMs`. */
export function useDebounced<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value)

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs)
    return () => clearTimeout(timer)
  }, [value, delayMs])

  return debounced
}

/** The material types of the current organization. null while loading. */
export function useMaterialTypes(): MaterialType[] | null {
  const [types, setTypes] = useState<MaterialType[] | null>(null)

  useEffect(() => {
    let cancelled = false
    listMaterialTypes()
      .then((list) => !cancelled && setTypes(list))
      .catch(() => !cancelled && setTypes([]))
    return () => {
      cancelled = true
    }
  }, [])

  return types
}
