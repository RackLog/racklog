import { useEffect, useState } from 'react'
import { listCollections, listMaterialTypes } from './api'
import type { Collection, MaterialType } from './types'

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

/**
 * The collections of the current organization, by position. null while
 * loading, empty when there are none or they cannot be loaded (offline).
 */
export function useCollections(): Collection[] | null {
  const [collections, setCollections] = useState<Collection[] | null>(null)

  useEffect(() => {
    let cancelled = false
    listCollections()
      .then((list) => !cancelled && setCollections(list))
      .catch(() => !cancelled && setCollections([]))
    return () => {
      cancelled = true
    }
  }, [])

  return collections
}
