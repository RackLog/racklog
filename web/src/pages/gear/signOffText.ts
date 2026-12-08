// How sign-offs are described in lists and dialogs.

import { formatDate } from '../../format'
import type { SignOff } from '../../types'

/** "01.11.2026 bis 30.11.2026". */
export const signOffPeriod = (s: Pick<SignOff, 'start_date' | 'end_date'>): string =>
  `${formatDate(s.start_date)} bis ${formatDate(s.end_date)}`

/** "Abgenommen von Max Muster am 30.11.2026". */
export const signedLine = (s: Pick<SignOff, 'signer_name' | 'signed_at'>): string =>
  `Abgenommen von ${s.signer_name || 'unbekannt'} am ${formatDate(s.signed_at)}`

export const checkCount = (n: number): string => (n === 1 ? '1 Prüfung' : `${n} Prüfungen`)

/** What a sign-off covers besides the period: types and collections, or "alle". */
export function signOffScope(s: Pick<SignOff, 'type_names' | 'collection_names'>): string {
  const types = s.type_names?.length ? s.type_names.join(', ') : 'alle Typen'
  const collections = s.collection_names?.length ? `Sammlung ${s.collection_names.join(', ')}` : 'alle Sammlungen'
  return `${types}, ${collections}`
}
