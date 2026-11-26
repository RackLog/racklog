// The areas of an organization, who may see them and how they are shown in
// the navigation bar (phones) and the navigation rail (wide screens).

import { roleAtLeast } from '../session'
import type { Role } from '../types'
import type { IconName } from '../ui'

export type Section =
  | 'uebersicht'
  | 'material'
  | 'typen'
  | 'sammlungen'
  | 'import'
  | 'auswertung'
  | 'team'
  | 'einstellungen'

export interface Destination {
  section: Section
  label: string
  icon: IconName
  /** The lowest role that may open it. */
  minimum: Role
}

export const DESTINATIONS: Record<Section, Destination> = {
  uebersicht: { section: 'uebersicht', label: 'Übersicht', icon: 'racklog', minimum: 'viewer' },
  material: { section: 'material', label: 'Material', icon: 'inventory', minimum: 'viewer' },
  typen: { section: 'typen', label: 'Typen', icon: 'category', minimum: 'viewer' },
  sammlungen: { section: 'sammlungen', label: 'Sammlungen', icon: 'widgets', minimum: 'viewer' },
  import: { section: 'import', label: 'Import', icon: 'upload-file', minimum: 'inspector' },
  auswertung: { section: 'auswertung', label: 'Auswertung', icon: 'analytics', minimum: 'viewer' },
  team: { section: 'team', label: 'Team', icon: 'group', minimum: 'viewer' },
  einstellungen: {
    section: 'einstellungen',
    label: 'Einstellungen',
    icon: 'settings',
    minimum: 'admin',
  },
}

/** The bottom bar on phones; everything else is under "Mehr". */
export const BAR_SECTIONS: Section[] = ['uebersicht', 'material', 'auswertung']
export const MORE_SECTIONS: Section[] = ['sammlungen', 'typen', 'import', 'team', 'einstellungen']
export const RAIL_SECTIONS: Section[] = [
  'uebersicht',
  'material',
  'sammlungen',
  'typen',
  'auswertung',
  'team',
  'einstellungen',
]

export const allowed = (section: Section, role: Role): boolean =>
  roleAtLeast(role, DESTINATIONS[section].minimum)

/** "/material/12" → "material"; anything unknown → null. */
export function sectionOf(sub: string): Section | null {
  const first = sub.split('/')[1] ?? ''
  return first in DESTINATIONS ? (first as Section) : null
}

/**
 * Where to land when switching to another organization from `sub`: the same
 * area if the role there allows it, but never a detail page that belongs to
 * the old organization.
 */
export function switchTarget(sub: string, role: Role): string {
  const section = sectionOf(sub)
  return section && allowed(section, role) ? `/${section}` : '/uebersicht'
}
