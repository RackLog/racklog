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
}

export function ListItem({ title, detail, actions }: ListItemProps) {
  return (
    <li className="list-item">
      <div className="list-text">
        <span>{title}</span>
        {detail && <span className="muted">{detail}</span>}
      </div>
      {actions && <div className="list-actions">{actions}</div>}
    </li>
  )
}
