// The gear of an organization as it was when the device last reached the
// server. Without a connection, searches and scans are answered from it.

import { nextCheckDate } from '../format'
import { productSerial } from '../scanner/productCode'
import { matchesSearch, searchWords } from '../searchText'
import type { MaterialDetail, MaterialSummary, MaterialType } from '../types'
import { GEAR, read, write } from './db'

export interface GearSnapshot {
  items: MaterialSummary[]
  /** ISO timestamp of the download. */
  saved_at: string
}

export const saveGear = (organizationId: number, items: MaterialSummary[]): Promise<boolean> =>
  write(GEAR, { items, saved_at: new Date().toISOString() } satisfies GearSnapshot, organizationId)

export const loadGear = (organizationId: number): Promise<GearSnapshot | undefined> =>
  read<GearSnapshot>(GEAR, organizationId)

/** The filters of the gear search, as in api.ts. */
export interface LocalSearch {
  q?: string
  tagId?: string
  active?: boolean
  materialTypeId?: number
  overdue?: boolean
  dueWithinDays?: number
  /** Only gear in this collection; 'none' for gear in no collection. */
  collection?: number | 'none'
  limit?: number
  offset?: number
}

const MS_PER_DAY = 86_400_000

/**
 * Filters stored gear the way the server's search does. "Due within" needs
 * the inspection intervals, so it finds nothing while the types are unknown.
 */
export function searchLocally(
  items: MaterialSummary[],
  search: LocalSearch,
  types: MaterialType[] | undefined,
): MaterialSummary[] {
  const words = searchWords(search.q ?? '')
  // A manufacturer's code searched for also finds the serial number in it.
  const serialInQ = productSerial(search.q?.trim() ?? '').toLowerCase()
  const code = search.tagId?.trim()
  const named = code ? namedByCode(items, code) : null
  const typeById = new Map(types?.map((t) => [t.id, t]))
  const now = Date.now()

  const found = items.filter((m) => {
    if (named && !named.has(m)) return false
    if (
      !matchesSearch(words, m.tag_id, m.alt_name, m.serial_number ?? '') &&
      !(serialInQ && m.serial_number?.toLowerCase() === serialInQ)
    ) {
      return false
    }
    if (search.active !== undefined && m.active !== search.active) return false
    if (search.materialTypeId !== undefined && m.material_type_id !== search.materialTypeId) return false
    if (search.collection === 'none' && m.collection_id != null) return false
    if (typeof search.collection === 'number' && m.collection_id !== search.collection) return false
    if (search.overdue && !(m.active && m.is_overdue)) return false
    if (search.dueWithinDays) {
      const next = nextCheckDate(m.last_check_date, typeById.get(m.material_type_id))
      if (!m.active || m.is_overdue || !next) return false
      if (next.getTime() > now + search.dueWithinDays * MS_PER_DAY) return false
    }
    return true
  })

  // The server lists the newest gear first.
  found.sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id)
  const offset = search.offset ?? 0
  return found.slice(offset, offset + (search.limit ?? 50))
}

/**
 * The gear a scanned code names, as the server's search finds it: the
 * pieces with this tag, or else the one piece whose serial number is the code
 * or the one in it (a manufacturer's code). `code` is trimmed.
 */
function namedByCode(items: MaterialSummary[], code: string): Set<MaterialSummary> {
  const lower = code.toLowerCase()
  const tagged = items.filter((m) => m.tag_id.toLowerCase() === lower)
  if (tagged.length > 0) return new Set(tagged)
  const serials = [lower, productSerial(code).toLowerCase()].filter(Boolean)
  const numbered = items.filter((m) => m.serial_number && serials.includes(m.serial_number.toLowerCase()))
  return new Set(numbered.length === 1 ? numbered : [])
}

/**
 * A piece of gear from the stored list, for pages that were never opened
 * while online. The list knows neither the history nor the linked gear.
 */
export const detailFromSummary = (summary: MaterialSummary): MaterialDetail => ({
  ...summary,
  checks: null,
  linked_materials: null,
  history_missing: true,
})
