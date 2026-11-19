// What state a piece of gear is in, derived the same way everywhere: the list
// row, the detail page and linked gear. "Overdue" comes from the server
// (is_overdue); "due soon" is active, not overdue and due within 30 days,
// matching the server's due_within_days filter and the overview numbers.

import { nextCheckDate } from '../../format'
import type { CheckResult, MaterialType } from '../../types'
import type { IconName } from '../../ui'

export const DUE_SOON_DAYS = 30

export type GearState =
  | 'ok'
  | 'due-soon'
  | 'overdue'
  | 'no-interval'
  | 'inactive'
  | 'discarded'

export type GearTone = 'success' | 'warning' | 'error' | 'neutral'

export interface GearStatus {
  state: GearState
  /** When the next inspection is due; null without interval or check. */
  next: Date | null
  /** Whole days from today until `next`; negative when it is in the past. */
  days: number | null
}

interface StatusInput {
  active: boolean
  is_overdue: boolean
  last_check_date?: string
}

const MS_PER_DAY = 86_400_000

/** Whole calendar days from today to `date` (local time). */
export function daysFromToday(date: Date): number {
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  const end = new Date(date)
  end.setHours(0, 0, 0, 0)
  return Math.round((end.getTime() - start.getTime()) / MS_PER_DAY)
}

export function gearStatus(
  material: StatusInput,
  type: MaterialType | undefined,
  lastResult?: CheckResult,
): GearStatus {
  const next = nextCheckDate(material.last_check_date, type)
  const days = next ? daysFromToday(next) : null
  let state: GearState
  if (!material.active) state = lastResult === 'Discarded' ? 'discarded' : 'inactive'
  else if (material.is_overdue) state = 'overdue'
  else if (days !== null && days <= DUE_SOON_DAYS) state = 'due-soon'
  else if (next === null) state = 'no-interval'
  else state = 'ok'
  return { state, next, days }
}

export interface StateLook {
  label: string
  icon: IconName
  tone: GearTone
}

export const stateLook: Record<GearState, StateLook> = {
  ok: { label: 'Geprüft', icon: 'check-circle', tone: 'success' },
  'due-soon': { label: 'Bald fällig', icon: 'schedule', tone: 'warning' },
  overdue: { label: 'Überfällig', icon: 'warning', tone: 'error' },
  'no-interval': { label: 'Ohne Intervall', icon: 'check', tone: 'neutral' },
  inactive: { label: 'Inaktiv', icon: 'block', tone: 'neutral' },
  discarded: { label: 'Ausgesondert', icon: 'cancel', tone: 'error' },
}

/** "heute", "morgen", "in 12 Tagen", "seit 3 Tagen". */
export function relativeDays(days: number): string {
  if (days === 0) return 'heute'
  if (days === 1) return 'morgen'
  if (days === -1) return 'seit gestern'
  return days > 1 ? `in ${days} Tagen` : `seit ${-days} Tagen`
}

/** Short form for list rows: "12 T.", "heute", "3 T. drüber". */
export function shortDays(days: number): string {
  if (days === 0) return 'heute fällig'
  return days > 0 ? `in ${days} T.` : `${-days} T. drüber`
}

/**
 * The end of the manufacturer's lifespan, counted from the production month,
 * or null when either is unknown.
 */
export function lifespanEnd(productionDate: string, years: number | undefined): Date | null {
  const found = /^(\d{4})-(\d{2})$/.exec(productionDate)
  if (!found || !years) return null
  return new Date(Number(found[1]) + years, Number(found[2]) - 1, 1)
}

/** "alle 365 Tage" reads worse than "jährlich" for the common intervals. */
export function intervalLabel(days: number | undefined): string {
  if (!days) return 'Kein Prüfintervall'
  if (days === 365) return 'Jährlich prüfen'
  if (days === 730) return 'Alle 2 Jahre prüfen'
  if (days === 183 || days === 182 || days === 180) return 'Halbjährlich prüfen'
  if (days === 91 || days === 90) return 'Vierteljährlich prüfen'
  if (days === 30 || days === 31) return 'Monatlich prüfen'
  if (days === 7) return 'Wöchentlich prüfen'
  return `Alle ${days} Tage prüfen`
}

/** The interval in a word or two, for list rows: "jährlich", "alle 90 T.". */
export function shortInterval(days: number | undefined): string {
  if (!days) return 'kein Intervall'
  if (days === 365) return 'jährlich'
  if (days === 730) return 'alle 2 J.'
  if (days === 183 || days === 182 || days === 180) return 'halbjährlich'
  if (days === 91 || days === 90) return 'vierteljährlich'
  if (days === 30 || days === 31) return 'monatlich'
  if (days === 7) return 'wöchentlich'
  return `alle ${days} T.`
}

/** The status in one word, in its tone: "Überfällig", "in 12 T.", "OK". */
export function statusWord(status: GearStatus, checked: boolean): string {
  switch (status.state) {
    case 'overdue':
      return 'Überfällig'
    case 'due-soon':
      return status.days !== null ? shortDays(status.days) : 'Bald fällig'
    case 'inactive':
      return 'Inaktiv'
    case 'discarded':
      return 'Ausgesondert'
    case 'no-interval':
      return checked ? 'OK' : 'Ungeprüft'
    case 'ok':
      return 'OK'
  }
}

