export interface TabItem {
  label: string
  href: string
  /** Marks the tab of the page that is currently shown. */
  current: boolean
}

export interface TabsProps {
  /** Describes the navigation for screen readers, e.g. "Bereiche". */
  label: string
  items: TabItem[]
}

/** Navigation between sections of a page, as primary tabs with an indicator. */
export function Tabs({ label, items }: TabsProps) {
  return (
    <nav className="tabs" aria-label={label}>
      {items.map((item) => (
        <a
          key={item.href}
          className="tab"
          href={item.href}
          aria-current={item.current ? 'page' : undefined}
        >
          <span className="tab-label">
            {item.label}
            <span className="tab-indicator" aria-hidden="true" />
          </span>
        </a>
      ))}
    </nav>
  )
}
