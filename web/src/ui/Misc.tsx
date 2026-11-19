import type { CSSProperties, ReactNode } from 'react'
import { Icon } from './Icon'
import type { IconName } from './icons'

export interface DividerProps {
  /** Indents the line from the leading edge, as between list items. */
  inset?: boolean
}

export function Divider({ inset = false }: DividerProps) {
  return <hr className={inset ? 'divider is-inset' : 'divider'} />
}

export interface EmptyStateProps {
  icon?: IconName
  title: string
  children?: ReactNode
  /** Usually one Button. */
  action?: ReactNode
}

/** Shown where a list or page has nothing yet, or cannot be shown. */
export function EmptyState({ icon = 'inbox', title, children, action }: EmptyStateProps) {
  return (
    <div className="empty-state">
      <span className="empty-state-icon" aria-hidden="true">
        <Icon name={icon} size={24} />
      </span>
      <h2 className="empty-state-title">{title}</h2>
      {children && <div className="empty-state-text">{children}</div>}
      {action && <div className="empty-state-action">{action}</div>}
    </div>
  )
}

export interface SkeletonProps {
  /** text: line of text; rect: a block; circle: an avatar. */
  shape?: 'text' | 'rect' | 'circle'
  width?: number | string
  height?: number | string
  /** Several text lines; the last one is shorter. */
  lines?: number
}

/** Placeholder with a soft shimmer while content loads. */
export function Skeleton({ shape = 'text', width, height, lines = 1 }: SkeletonProps) {
  const style: CSSProperties = { width, height }
  if (shape === 'text' && lines > 1) {
    return (
      <span className="skeleton-lines" aria-hidden="true">
        {Array.from({ length: lines }, (_, i) => (
          <span
            key={i}
            className="skeleton skeleton-text"
            style={i === lines - 1 ? { width: '60%' } : undefined}
          />
        ))}
      </span>
    )
  }
  return <span className={`skeleton skeleton-${shape}`} style={style} aria-hidden="true" />
}

export type StatTone = 'neutral' | 'primary' | 'success' | 'warning' | 'error'

export interface StatCardProps {
  label: string
  value: ReactNode
  icon?: IconName
  tone?: StatTone
  /** A short note below, e.g. "+3 seit letztem Monat". */
  trend?: ReactNode
  /** Makes the whole card a link. */
  href?: string
}

/** A key number with its label, e.g. on a dashboard. */
export function StatCard({ label, value, icon, tone = 'neutral', trend, href }: StatCardProps) {
  const content = (
    <>
      <span className="stat-card-top">
        <span className="stat-card-label">{label}</span>
        {icon && <Icon name={icon} size={16} />}
      </span>
      <span className="stat-card-value">{value}</span>
      {trend && <span className="stat-card-trend">{trend}</span>}
    </>
  )
  const classes = `stat-card stat-card-${tone}`
  return href !== undefined ? (
    <a className={`${classes} is-link`} href={href}>
      {content}
    </a>
  ) : (
    <div className={classes}>{content}</div>
  )
}

export interface PageHeaderProps {
  title: string
  /** Line under the title. */
  subtitle?: ReactNode
  /** Link target of a back arrow, e.g. the list a detail page belongs to. */
  back?: { href: string; label: string }
  /** Buttons on the trailing side; they wrap below the title on phones. */
  actions?: ReactNode
}

/** The title row at the top of a page; actions sit beside it when they fit. */
export function PageHeader({ title, subtitle, back, actions }: PageHeaderProps) {
  return (
    <header className="page-header">
      {back && (
        <a className="page-header-back" href={back.href}>
          <Icon name="arrow-back" size={20} />
          <span>{back.label}</span>
        </a>
      )}
      <div className="page-header-row">
        <div className="page-header-text">
          <h1 className="page-title">{title}</h1>
          {subtitle && <div className="page-subtitle">{subtitle}</div>}
        </div>
        {actions && <div className="page-header-actions">{actions}</div>}
      </div>
    </header>
  )
}
