import { Icon } from './Icon'
import type { IconName } from './icons'

export interface NavigationItem {
  key: string
  label: string
  icon: IconName
  /** Link target. Leave out and pass `onClick` for items that open something. */
  href?: string
  onClick?: () => void
  active: boolean
  /** A small count or dot on the icon; true shows a dot. */
  badge?: number | true
}

export interface NavigationBarProps {
  /** Describes the navigation for screen readers. */
  label: string
  items: NavigationItem[]
}

/** Bottom navigation for phones: icon and label, active indicator pill. */
export function NavigationBar({ label, items }: NavigationBarProps) {
  return (
    <nav className="nav-bar" aria-label={label}>
      {items.map((item) => (
        <NavigationEntry key={item.key} item={item} className="nav-bar-item" />
      ))}
    </nav>
  )
}

/** One destination; shared by NavigationBar and NavigationRail. */
export function NavigationEntry({ item, className }: { item: NavigationItem; className: string }) {
  const content = (
    <>
      <span className="nav-indicator" aria-hidden="true" />
      <span className="nav-icon">
        <Icon name={item.icon} filled={item.active} />
        {item.badge !== undefined && (
          <span className={item.badge === true ? 'nav-badge is-dot' : 'nav-badge'}>
            {item.badge === true ? '' : item.badge > 99 ? '99+' : item.badge}
          </span>
        )}
      </span>
      <span className="nav-label">{item.label}</span>
    </>
  )

  const classes = item.active ? `${className} is-active` : className
  if (item.href !== undefined) {
    return (
      <a
        className={classes}
        href={item.href}
        aria-current={item.active ? 'page' : undefined}
        onClick={item.onClick}
      >
        {content}
      </a>
    )
  }
  return (
    <button type="button" className={classes} onClick={item.onClick} aria-haspopup="dialog">
      {content}
    </button>
  )
}
