import type {
  CheckResult,
  GearCategory,
  GearMaterial,
  MaterialSummary,
  MaterialType,
  Role,
} from './types'

const dateFormat = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium' })
const monthFormat = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric' })

/** "2025-01-17T10:00:00Z" becomes "17.01.2025". */
export function formatDate(iso: string | undefined): string {
  if (!iso) return '–'
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '–' : dateFormat.format(date)
}

/** A day "2024-04-15" becomes "15.04.2024", read as a local day, not as UTC midnight. */
export function formatDay(day: string | undefined): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day ?? '')
  if (!match) return day || '–'
  return dateFormat.format(new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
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

export const REPAIR_LABEL = 'Instand gesetzt'

/** The longest note of an inspection the server takes. */
export const CHECK_NOTE_MAX = 1000

/** What an inspection is called: its result, or that it was a repair. */
export const checkLabel = (check: { result: CheckResult; repair?: boolean }): string =>
  check.repair ? REPAIR_LABEL : checkResultLabel[check.result]

/** The name to show for a piece of gear: its name, else its tag ID, else its type. */
export const materialName = (
  m: Pick<MaterialSummary, 'alt_name' | 'tag_id' | 'material_type_name'>,
): string => m.alt_name || m.tag_id || m.material_type_name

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

export const roleLabel: Record<Role, string> = {
  owner: 'Inhaber',
  admin: 'Admin',
  inspector: 'Prüfer',
  viewer: 'Leser',
}

/** What each role may do, for the people who assign them. */
export const roleDescription: Record<Role, string> = {
  owner: 'Alles, auch Inhaber ernennen',
  admin: 'Mitglieder, Einladungen und Materialtypen verwalten',
  inspector: 'Material anlegen, ändern und prüfen',
  viewer: 'Nur ansehen und Berichte herunterladen',
}

export const categoryLabel: Record<GearCategory, string> = {
  harness: 'Gurt',
  helmet: 'Helm',
  lanyard: 'Verbindungsmittel',
  fall_arrester: 'Auffanggerät',
  rope: 'Seil',
  sling: 'Schlinge',
  connector: 'Karabiner',
  descender: 'Abseilgerät',
  ascender: 'Seilklemme',
  belay_device: 'Sicherungsgerät',
  auto_belay: 'Selbstsicherungsautomat',
  pulley: 'Rolle',
  anchor: 'Anschlagmittel',
  rescue: 'Rettung',
  via_ferrata: 'Klettersteigset',
  other: 'Sonstiges',
}

export const gearMaterialLabel: Record<GearMaterial, string> = {
  textile: 'Textil',
  metal: 'Metall',
  mixed: 'Textil und Metall',
}
