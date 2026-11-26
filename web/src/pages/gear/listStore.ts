// Keeps the gear list's filters, loaded rows and scroll position while the
// user looks at a piece of gear. The list is remounted on every navigation
// (and per selected item in the two-pane layout), so without this a trip to
// the detail page would lose the search and start loading from scratch.

import { useEffect } from 'react'
import { onSynced } from '../../offline/sync'
import type { MaterialSummary } from '../../types'

export type StatusFilter = 'active' | 'inactive' | 'all'

/**
 * How the list is ordered. "due" puts what needs attention first; "created"
 * is the server's order, newest gear first.
 */
export type GearSort = 'due' | 'name' | 'checked' | 'type' | 'created'

const SORT_KEY = 'racklog.gear.sort'
const SORTS: GearSort[] = ['due', 'name', 'checked', 'type', 'created']

/** The order the user last chose on this device. A convenience only. */
export function rememberedSort(): GearSort {
  try {
    const value = localStorage.getItem(SORT_KEY) as GearSort | null
    return value && SORTS.includes(value) ? value : 'due'
  } catch {
    return 'due'
  }
}

export function rememberSort(sort: GearSort): void {
  try {
    localStorage.setItem(SORT_KEY, sort)
  } catch {
    // Not remembered; it still applies until the page is reloaded.
  }
}

export interface GearFilters {
  search: string
  status: StatusFilter
  typeId: number | null
  /** Only overdue gear, or only gear due within this many days. */
  due: 'overdue' | number | null
  /** Only gear in this collection, or in none. */
  collection: number | 'none' | null
}

export const defaultFilters: GearFilters = {
  search: '',
  status: 'active',
  typeId: null,
  due: null,
  collection: null,
}

export interface GearResult {
  /** The search this result belongs to. */
  key: string
  /**
   * Overdue and due-soon gear fetched on their own (so paging never hides
   * them), then the pages of the plain search; each piece once, in the
   * server's order.
   */
  items: MaterialSummary[]
  /** How many rows of the plain search are loaded, the offset of the next page. */
  loaded: number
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

// The piece the search opened on its own because its tag matched exactly.
// When the user leaves it, the list starts with an empty, focused search,
// ready for the next scan.
let scanOpened: { orgId: number; id: number } | null = null

export function markScanOpened(orgId: number, id: number): void {
  scanOpened = { orgId, id }
}

/** The piece the search opened by its tag in this organization, or null. */
export const scanOpenedId = (orgId: number): number | null =>
  scanOpened?.orgId === orgId ? scanOpened.id : null

export function clearScanOpened(): void {
  scanOpened = null
}

// Continuous NFC at the search field stays on across visits to detail pages.
let nfcWanted = false
export const nfcSearchWanted = (): boolean => nfcWanted
export function setNfcSearchWanted(on: boolean): void {
  nfcWanted = on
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
export const LIST_PARAMS = ['ueberfaellig', 'faellig', 'typ', 'sammlung', 'neu']

/**
 * Filters from deep links: "?ueberfaellig=1" (overdue), "?faellig=30" (due
 * within N days), "?typ=ID" (one material type) and "?sammlung=ID" or
 * "?sammlung=keine" (one collection, or none). null when the query has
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
  const collection = params.get('sammlung')
  if (collection === 'keine') {
    filters.collection = 'none'
    found = true
  } else if (collection && Number.isInteger(Number(collection)) && Number(collection) > 0) {
    filters.collection = Number(collection)
    found = true
  }
  return found ? filters : null
}
