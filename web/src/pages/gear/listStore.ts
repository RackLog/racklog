// Keeps the gear list's filters, loaded rows and scroll position while the
// user looks at a piece of gear. The list is remounted on every navigation
// (and per selected item in the two-pane layout), so without this a trip to
// the detail page would lose the search and start loading from scratch.

import { useEffect } from 'react'
import { onSynced } from '../../offline/sync'
import type { MaterialSummary } from '../../types'

export type StatusFilter = 'active' | 'inactive' | 'all'

export interface GearFilters {
  search: string
  status: StatusFilter
  typeId: number | null
  /** Only overdue gear, or only gear due within this many days. */
  due: 'overdue' | number | null
}

export const defaultFilters: GearFilters = { search: '', status: 'active', typeId: null, due: null }

export interface GearResult {
  /** The search this result belongs to. */
  key: string
  items: MaterialSummary[]
  /** Whether the server may have more than what is loaded. */
  more: boolean
}

interface Saved {
  orgId: number
  filters: GearFilters
  result: GearResult | null
  scrollTop: number
}

let saved: Saved | null = null

/** What the list looked like when it was last left in this organization. */
export function restoreList(orgId: number): Saved | null {
  return saved?.orgId === orgId ? saved : null
}

export function rememberList(state: Saved): void {
  saved = state
}

const listeners = new Set<() => void>()

/** Tells a visible list that gear changed (e.g. an inspection was recorded). */
export function invalidateGearList(): void {
  for (const listener of listeners) listener()
}

// Inspections recorded offline have reached the server: lists show its version.
onSynced(invalidateGearList)

/** Calls `onChange` whenever invalidateGearList() is called. */
export function useGearListChanges(onChange: () => void): void {
  useEffect(() => {
    listeners.add(onChange)
    return () => {
      listeners.delete(onChange)
    }
  }, [onChange])
}

/** Query parameters the list understands; see filtersFromQuery. */
export const LIST_PARAMS = ['ueberfaellig', 'faellig', 'typ', 'neu']

/**
 * Filters from deep links: "?ueberfaellig=1" (overdue), "?faellig=30" (due
 * within N days) and "?typ=ID" (one material type). null when the query has
 * none of them.
 */
export function filtersFromQuery(query: string): GearFilters | null {
  const params = new URLSearchParams(query)
  const days = Number(params.get('faellig'))
  const typeId = Number(params.get('typ'))
  const filters = { ...defaultFilters }
  let found = false
  if (params.has('ueberfaellig')) {
    filters.due = 'overdue'
    found = true
  } else if (params.has('faellig') && Number.isInteger(days) && days >= 1 && days <= 365) {
    filters.due = days
    found = true
  }
  if (params.has('typ') && Number.isInteger(typeId) && typeId > 0) {
    filters.typeId = typeId
    found = true
  }
  return found ? filters : null
}
