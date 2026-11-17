import type { ReactNode } from 'react'

export function List({ children }: { children: ReactNode }) {
  return <ul className="list">{children}</ul>
}

export interface ListItemProps {
  title: ReactNode
  /** Secondary line below the title. */
  detail?: ReactNode
  /** Buttons on the right. */
  actions?: ReactNode
  /** Makes the text a link, e.g. to a detail page. */
  href?: string
}

export function ListItem({ title, detail, actions, href }: ListItemProps) {
  const text = (
    <>
      <span>{title}</span>
      {detail && <span className="muted">{detail}</span>}
    </>
  )

  return (
    <li className="list-item">
      {href ? (
        <a className="list-text list-link" href={href}>
          {text}
        </a>
      ) : (
        <div className="list-text">{text}</div>
      )}
      {actions && <div className="list-actions">{actions}</div>}
    </li>
  )
}
