import type { CheckResult, MaterialSummary, MaterialType } from './types'

const dateFormat = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium' })
const monthFormat = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric' })

/** "2025-01-17T10:00:00Z" becomes "17.01.2025". */
export function formatDate(iso: string | undefined): string {
  if (!iso) return '–'
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '–' : dateFormat.format(date)
}

/** "2024-03" becomes "März 2024". */
export function formatMonth(yearMonth: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(yearMonth)
  if (!match) return yearMonth || '–'
  return monthFormat.format(new Date(Number(match[1]), Number(match[2]) - 1, 1))
}

/** Today as "YYYY-MM-DD" in local time, the format of <input type="date">. */
export function today(): string {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

export const checkResultLabel: Record<CheckResult, string> = {
  Passed: 'Bestanden',
  Discarded: 'Ausgesondert',
}

/** The name to show for a piece of gear: its name, or else its tag ID. */
export const materialName = (m: Pick<MaterialSummary, 'alt_name' | 'uuid'>): string =>
  m.alt_name || m.uuid

/** When the next inspection is due, or null if the type has no interval. */
export function nextCheckDate(
  lastCheck: string | undefined,
  type: MaterialType | undefined,
): Date | null {
  if (!lastCheck || !type?.check_interval_days) return null
  const date = new Date(lastCheck)
  date.setDate(date.getDate() + type.check_interval_days)
  return date
}
