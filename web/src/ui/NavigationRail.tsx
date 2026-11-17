import type { ReactNode } from 'react'
import { NavigationEntry, type NavigationItem } from './NavigationBar'

export interface NavigationRailProps {
  label: string
  items: NavigationItem[]
  /** Slot above the destinations, usually a Fab. */
  fab?: ReactNode
  /** Slot at the bottom, e.g. the account avatar. */
  bottom?: ReactNode
}

/** Side navigation for wide screens. */
export function NavigationRail({ label, items, fab, bottom }: NavigationRailProps) {
  return (
    <aside className="nav-rail">
      {fab && <div className="nav-rail-fab">{fab}</div>}
      <nav className="nav-rail-items" aria-label={label}>
        {items.map((item) => (
          <NavigationEntry key={item.key} item={item} className="nav-rail-item" />
        ))}
      </nav>
      {bottom && <div className="nav-rail-bottom">{bottom}</div>}
    </aside>
  )
}
