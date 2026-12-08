// The spare part lines of the type form and what is saved from them.

import type { MaterialTypeInput, MaterialTypePart } from '../../types'

/** The server takes at most this many parts per type. */
export const MAX_PARTS = 50

/** A part as it is edited. `key` tells the lines apart, `id` is the server's. */
export interface PartRow {
  key: number
  id?: number
  name: string
}

let lastKey = 0
export const newRow = (part?: MaterialTypePart): PartRow => ({ key: ++lastKey, id: part?.id, name: part?.name ?? '' })

/** The lines for a type's parts. Copies stored by older versions have none. */
export const partRows = (parts: MaterialTypePart[] | undefined): PartRow[] => (parts ?? []).map(newRow)

/** What changes in the lines, to tell whether the form has unsaved input. */
export const partsSnapshot = (rows: PartRow[]): [number | undefined, string][] => rows.map((r) => [r.id, r.name])

/**
 * What is wrong with the lines, by key. A new line left empty is not a
 * problem, it is simply not saved; a part that exists needs a name.
 */
export function partProblems(rows: PartRow[]): Map<number, string> {
  const problems = new Map<number, string>()
  const seen = new Set<string>()
  for (const row of rows) {
    const name = row.name.trim()
    if (name === '') {
      if (row.id !== undefined) problems.set(row.key, 'Namen eingeben oder das Teil entfernen.')
      continue
    }
    const folded = name.toLocaleLowerCase('de')
    if (seen.has(folded)) problems.set(row.key, `„${name}“ steht schon in der Liste.`)
    seen.add(folded)
  }
  return problems
}

/** The parts as the API takes them: trimmed, in order, empty new lines left out. */
export const partsInput = (rows: PartRow[]): NonNullable<MaterialTypeInput['parts']> =>
  rows
    .map((r) => ({ id: r.id, name: r.name.trim() }))
    .filter((p) => p.id !== undefined || p.name !== '')
    .map((p) => (p.id === undefined ? { name: p.name } : p))
