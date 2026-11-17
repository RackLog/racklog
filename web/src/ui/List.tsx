import type { ReactNode } from 'react'
import { Icon } from './Icon'

export interface ListProps {
  children: ReactNode
  /**
   * segmented (default): every item is its own tonal block with a small gap,
   * the expressive list style. plain: rows without containers.
   */
  variant?: 'segmented' | 'plain'
}

export function List({ children, variant = 'segmented' }: ListProps) {
  return <ul className={`list list-${variant}`}>{children}</ul>
}

export interface ListItemProps {
  title: ReactNode
  /** Secondary line below the title. */
  detail?: ReactNode
  /** Avatar, icon or similar before the text. */
  leading?: ReactNode
  /** Buttons on the right. */
  actions?: ReactNode
  /** Makes the text a link, e.g. to a detail page. */
  href?: string
}

export function ListItem({ title, detail, leading, actions, href }: ListItemProps) {
  const text = (
    <>
      {leading && <span className="list-leading">{leading}</span>}
      <span className="list-text">
        <span className="list-title">{title}</span>
        {detail && <span className="list-detail">{detail}</span>}
      </span>
    </>
  )

  return (
    <li className={href ? 'list-item is-link' : 'list-item'}>
      {href ? (
        <a className="list-main list-link" href={href}>
          {text}
          {!actions && <Icon name="chevron-right" className="list-chevron" />}
        </a>
      ) : (
        <div className="list-main">{text}</div>
      )}
      {actions && <div className="list-actions">{actions}</div>}
    </li>
  )
}
