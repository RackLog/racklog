// The state of the guided setup is derived from the data, so it survives
// leaving halfway and switching devices. Only "no collections wanted" cannot
// be derived; it is kept per organization in this browser.

export type StartStep = 'sammlungen' | 'typen' | 'material' | 'fertig'

const skipKey = (orgId: number): string => `racklog.start.skip-collections.${orgId}`

/** Whether the user said this organization has only one area. */
export function collectionsSkipped(orgId: number): boolean {
  try {
    return localStorage.getItem(skipKey(orgId)) === '1'
  } catch {
    return false
  }
}

export function skipCollections(orgId: number): void {
  try {
    localStorage.setItem(skipKey(orgId), '1')
  } catch {
    // Without storage the step is offered again next time; no harm done.
  }
}

export interface StartFacts {
  /** null when the collections could not be loaded, e.g. an older server. */
  collections: number | null
  types: number
  materials: number
  skipped: boolean
}

/**
 * The first open step. An organization that has gear is set up, even
 * without collections: those are only offered in the "Erste Schritte" list.
 */
export function openStep({ collections, types, materials, skipped }: StartFacts): StartStep {
  if (materials > 0) return 'fertig'
  if (collections === 0 && !skipped) return 'sammlungen'
  if (types === 0) return 'typen'
  return 'material'
}
