import type { ReactNode } from 'react'

export interface CardProps {
  title?: string
  /** Buttons shown next to the title. */
  actions?: ReactNode
  children: ReactNode
}

/** A titled box that groups related content on a page. */
export function Card({ title, actions, children }: CardProps) {
  return (
    <section className="card">
      {(title || actions) && (
        <header className="card-header">
          {title && <h2>{title}</h2>}
          {actions && <div className="card-actions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  )
}
