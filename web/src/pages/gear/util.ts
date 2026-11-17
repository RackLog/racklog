import { useSyncExternalStore } from 'react'
import type { MaterialType } from '../../types'

/** Whether the media query matches; re-renders when that changes. */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query)
      list.addEventListener('change', onChange)
      return () => list.removeEventListener('change', onChange)
    },
    () => window.matchMedia(query).matches,
  )
}

/** From here the gear pages show the list and the detail side by side. */
export const SPLIT_QUERY = '(min-width: 1200px)'

/** "1 Teil", "3 Teile". */
export const pieces = (count: number): string => `${count} ${count === 1 ? 'Teil' : 'Teile'}`

/** Whether a type carries any product data worth a card of its own. */
export function hasProductData(type: MaterialType): boolean {
  return Boolean(
    type.manufacturer ||
      type.model ||
      type.part_number ||
      type.category ||
      type.standards ||
      type.material ||
      type.lifespan_years ||
      type.weight_g ||
      type.strength_kn ||
      type.max_load_kg ||
      type.manual_url ||
      type.product_url,
  )
}

/** The standards field is free text separated by commas. */
export const splitStandards = (standards: string): string[] =>
  standards
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
