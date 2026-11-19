import { useEffect, useSyncExternalStore } from 'react'
import { unlockAudio } from '../../feedback'
import type { MaterialType } from '../../types'

/**
 * Sound needs a first touch of the page; an inspection saved after the
 * request returns can then still be heard.
 */
export function useAudioUnlock(): void {
  useEffect(() => {
    const unlock = () => unlockAudio()
    document.addEventListener('pointerdown', unlock, true)
    document.addEventListener('keydown', unlock, true)
    return () => {
      document.removeEventListener('pointerdown', unlock, true)
      document.removeEventListener('keydown', unlock, true)
    }
  }, [])
}

/** Whether the media query matches; re-renders when that changes. */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query)
      list.addEventListener('change', onChange)
      return () => list.removeEventListener('change', onChange)
    },
    () => window.matchMedia(query).matches,
  )
}

/** From here the gear pages show the list and the detail side by side. */
export const SPLIT_QUERY = '(min-width: 1200px)'

/** "1 Teil", "3 Teile". */
export const pieces = (count: number): string => `${count} ${count === 1 ? 'Teil' : 'Teile'}`

/** Whether a type carries any product data worth a card of its own. */
export function hasProductData(type: MaterialType): boolean {
  return Boolean(
    type.manufacturer ||
      type.model ||
      type.part_number ||
      type.category ||
      type.standards ||
      type.material ||
      type.lifespan_years ||
      type.weight_g ||
      type.strength_kn ||
      type.max_load_kg ||
      type.manual_url ||
      type.product_url,
  )
}

/** The standards field is free text separated by commas. */
export const splitStandards = (standards: string): string[] =>
  standards
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)

const dateTimeFormat = new Intl.DateTimeFormat('de-DE', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})
const dayFormat = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })

/**
 * "19.11.2026, 14:02". Inspections that only carry a day (imported or
 * entered with a date, stored as midnight UTC) show the day alone, since
 * their time of day is not known.
 */
export function formatDateTime(iso: string | undefined): string {
  if (!iso) return '–'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '–'
  const dayOnly = date.getUTCHours() === 0 && date.getUTCMinutes() === 0 && date.getUTCSeconds() === 0 && date.getUTCMilliseconds() === 0
  return dayOnly ? dayFormat.format(date) : dateTimeFormat.format(date)
}

/** "19.11.2026", short and with even digits for lists. */
export function formatDay(iso: string | undefined): string {
  if (!iso) return '–'
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '–' : dayFormat.format(date)
}

/** Whether a search text could be a tag ID: at least 5 characters, no spaces. */
export const looksLikeTag = (text: string): boolean => text.length >= 5 && !/\s/.test(text)

/** Whether keys typed now belong to a field or a dialog and not to the page. */
export function typingInField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}

/** Whether a dialog (sheet, confirm, scanner) is open. */
export const dialogOpen = (): boolean => document.querySelector('dialog[open]') !== null
