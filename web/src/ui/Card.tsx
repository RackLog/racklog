import type { ReactNode } from 'react'

export interface CardProps {
  title?: string
  /** Line under the title. */
  subtitle?: ReactNode
  /** Buttons shown next to the title. */
  actions?: ReactNode
  /**
   * filled (default): tonal container. elevated: lifted with a shadow.
   * outlined: for content on a container that is already tonal.
   */
  variant?: 'filled' | 'elevated' | 'outlined'
  className?: string
  children: ReactNode
}

/** A titled tonal container that groups related content on a page. */
export function Card({ title, subtitle, actions, variant = 'filled', className, children }: CardProps) {
  return (
    <section className={['card', `card-${variant}`, className].filter(Boolean).join(' ')}>
      {(title || actions) && (
        <header className="card-header">
          <div className="card-heading">
            {title && <h2 className="card-title">{title}</h2>}
            {subtitle && <div className="card-subtitle">{subtitle}</div>}
          </div>
          {actions && <div className="card-actions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  )
}
