import type { MaterialSummary } from '../../types'

// Gear picked in the list, on its way to the page that changes several
// pieces at once. It lives only until that page has taken it, and not across
// a reload.
let pending: MaterialSummary[] | null = null

/** Hands the picked gear to the next bulk edit page that opens. */
export function handToBulkEdit(items: MaterialSummary[]) {
  pending = items
}

/** The gear handed over, or none. Only reads, so it is safe in a state initializer. */
export function handedToBulkEdit(): MaterialSummary[] {
  return pending ?? []
}

/** Forgets the handed-over gear once the page has it. */
export function clearBulkHandoff() {
  pending = null
}
