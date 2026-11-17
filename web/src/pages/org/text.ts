import { formatDate } from '../../format'

/** "1 Prüfung", "3 Prüfungen". */
export const plural = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`

const DAY = 24 * 60 * 60 * 1000

/** "heute", "gestern", "vor 3 Tagen", else the date. */
export function formatDay(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '–'
  const startOfToday = new Date()
  startOfToday.setHours(0, 0, 0, 0)
  const startOfDay = new Date(date)
  startOfDay.setHours(0, 0, 0, 0)
  const days = Math.round((startOfToday.getTime() - startOfDay.getTime()) / DAY)
  if (days === 0) return 'heute'
  if (days === 1) return 'gestern'
  if (days > 1 && days < 7) return `vor ${days} Tagen`
  return formatDate(iso)
}

/** "noch 5 Tage", "noch 1 Tag", "läuft heute ab". */
export function formatRemaining(iso: string): string {
  const days = Math.ceil((new Date(iso).getTime() - Date.now()) / DAY)
  if (Number.isNaN(days)) return ''
  if (days <= 0) return 'läuft heute ab'
  return days === 1 ? 'noch 1 Tag' : `noch ${days} Tage`
}
