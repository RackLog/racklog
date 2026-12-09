// When gear and its spare parts reach the end of their lifespan, and which
// parts a piece of gear had replaced, when and how often.
//
// The gear's lifespan counts from its production month, or from its first
// use when its type says so. A part's lifespan counts from the production
// month recorded with the newest repair that replaced it; a part never
// replaced is the original one, as old as the gear. These only warn: the
// gear stays in use until someone discards it.

import { formatMonth } from '../../format'
import type { Check, MaterialSummary, MaterialType, MaterialTypePart, ReplacedPart } from '../../types'
import { daysFromToday } from './status'

/** An end of a lifespan closer than this many days is shown as a warning. */
export const LIFESPAN_WARN_DAYS = 365

/**
 * The end of a lifespan of `years` counted from a production month
 * "YYYY-MM", or null when either is unknown.
 */
export function lifespanEnd(productionDate: string, years: number | undefined): Date | null {
  const found = /^(\d{4})-(\d{2})$/.exec(productionDate)
  if (!found || !years) return null
  return new Date(Number(found[1]) + years, Number(found[2]) - 1, 1)
}

/** The end of a lifespan of `years` counted from a day "YYYY-MM-DD", in local time, or null. */
function endFromDay(day: string, years: number): Date | null {
  const found = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (!found) return null
  return new Date(Number(found[1]) + years, Number(found[2]) - 1, Number(found[3]))
}

export interface GearLifespan {
  end: Date
  /**
   * What it counts from: the production month, the first use, or the
   * production month because the first use the type counts from is unknown.
   */
  from: 'production' | 'first_use' | 'production_instead'
}

/** The end of the gear's lifespan, or null without a lifespan or a date to count from. */
export function gearLifespan(
  material: Pick<MaterialSummary, 'production_date' | 'first_use_date'>,
  type: MaterialType | undefined,
): GearLifespan | null {
  const years = type?.lifespan_years
  if (!years) return null
  if (type.lifespan_from === 'first_use') {
    const end = endFromDay(material.first_use_date ?? '', years)
    if (end) return { end, from: 'first_use' }
    // Gear is never used before it is made, so this end comes no later.
    const instead = lifespanEnd(material.production_date, years)
    return instead && { end: instead, from: 'production_instead' }
  }
  const end = lifespanEnd(material.production_date, years)
  return end && { end, from: 'production' }
}

/** Whether an end of a lifespan is past or close enough to warn about. */
export const lifespanWarns = (end: Date | null): end is Date =>
  end !== null && daysFromToday(end) < LIFESPAN_WARN_DAYS

/** Whether text is a month "YYYY-MM", as the API takes it. */
export const isMonth = (text: string): boolean => /^\d{4}-(0[1-9]|1[0-2])$/.test(text)

/** "März 2030". */
const monthYear = (date: Date): string => date.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' })

/** "Lebensdauer endet März 2030", or "Lebensdauer seit März 2026 abgelaufen". */
export function lifespanText(end: Date): string {
  return daysFromToday(end) < 0 ? `Lebensdauer seit ${monthYear(end)} abgelaufen` : `Lebensdauer endet ${monthYear(end)}`
}

/** A spare part as the gear's history knows it. */
export interface PartRecord {
  name: string
  /** The type's part; missing for one only the history names. */
  part?: MaterialTypePart
  /** Named only by the history: renamed or removed from the type's list. */
  unlisted: boolean
  /** How many repairs replaced it. */
  count: number
  /** The newest repair that replaced it: its date, and the production month it recorded, or "". */
  last?: { date: string; productionDate: string }
}

const fold = (name: string): string => name.trim().toLocaleLowerCase('de')

/** The parts a repair replaced; by their names alone in details stored by older versions. */
const replacedIn = (check: Check): ReplacedPart[] =>
  check.replaced_parts ?? (check.parts ?? []).map((name) => ({ name }))

/**
 * The type's spare parts in their order, then names only the history knows,
 * each with how often and when last a repair replaced it. A replaced part
 * belongs to the type's part with its ID, so a part keeps its history when
 * it is renamed; by its name when it is not one of the type's parts, e.g.
 * it was removed, the gear changed its type, or the history is older.
 */
export function partRecords(type: MaterialType | undefined, checks: Check[]): PartRecord[] {
  const records: PartRecord[] = []
  const byId = new Map<number, PartRecord>()
  const byName = new Map<string, PartRecord>()
  for (const part of type?.parts ?? []) {
    if (byName.has(fold(part.name))) continue
    const record: PartRecord = { name: part.name, part, unlisted: false, count: 0 }
    records.push(record)
    byId.set(part.id, record)
    byName.set(fold(part.name), record)
  }
  // Without the type's list (still loading, or an old stored copy) nothing counts as removed.
  const listKnown = type?.parts !== undefined
  for (const check of checks) {
    if (!check.repair) continue
    const counted = new Set<PartRecord>()
    for (const replaced of replacedIn(check)) {
      let record =
        (replaced.part_id !== undefined ? byId.get(replaced.part_id) : undefined) ?? byName.get(fold(replaced.name))
      if (!record) {
        record = { name: replaced.name, unlisted: listKnown, count: 0 }
        records.push(record)
        byName.set(fold(replaced.name), record)
      }
      if (counted.has(record)) continue
      counted.add(record)
      record.count++
      // Waiting inspections come after the server's, so the order says nothing.
      if (!record.last || Date.parse(check.date) > Date.parse(record.last.date)) {
        record.last = { date: check.date, productionDate: replaced.production_date ?? '' }
      }
    }
  }
  return records
}

export interface PartLifespan {
  record: PartRecord
  name: string
  years: number
  /** The production month the lifespan counts from, or "" when it was not recorded. */
  from: string
  /** Never replaced: the gear's production month stands for the part's. */
  original: boolean
  /** Null when the production month is unknown. */
  end: Date | null
}

/** The lifespans of the parts of the type that have one, in the type's order. */
export function partLifespans(records: PartRecord[], gearProduction: string): PartLifespan[] {
  return records.flatMap((record) => {
    const years = record.part?.lifespan_years
    if (!years) return []
    const from = record.last ? record.last.productionDate : gearProduction
    return [{ record, name: record.name, years, from, original: !record.last, end: lifespanEnd(from, years) }]
  })
}

/** What a part's lifespan comes to, for the line of the part: "Lebensdauer bis März 2030". */
export function partLifespanText(lifespan: PartLifespan): string {
  if (!lifespan.end) {
    return lifespan.original
      ? `${lifespan.years} J. Lebensdauer, Herstellung des Teils unbekannt`
      : `${lifespan.years} J. Lebensdauer, Herstellung des neuen Teils nicht erfasst`
  }
  const source = lifespan.original ? 'Originalteil' : `Teil von ${formatMonth(lifespan.from)}`
  return daysFromToday(lifespan.end) < 0
    ? `${source}, Lebensdauer seit ${monthYear(lifespan.end)} abgelaufen`
    : `${source}, Lebensdauer bis ${monthYear(lifespan.end)}`
}

/** A replaced part for a line of text: "Nocke (Herst. 03/2025)", or the name alone. */
export function replacedPartText(part: ReplacedPart): string {
  const found = /^(\d{4})-(\d{2})$/.exec(part.production_date ?? '')
  return found ? `${part.name} (Herst. ${found[2]}/${found[1]})` : part.name
}

/** "Getauscht: Nocke (Herst. 03/2025), Feder" for a repair with parts, else "". */
export function replacedLine(check: Pick<Check, 'repair' | 'parts' | 'replaced_parts'>): string {
  if (!check.repair) return ''
  const parts = check.replaced_parts ?? (check.parts ?? []).map((name) => ({ name }))
  return parts.length > 0 ? `Getauscht: ${parts.map(replacedPartText).join(', ')}` : ''
}
