import type { ReactNode } from 'react'
import { Button, EmptyState, Icon } from '../../ui'
import { stateLook, type GearState } from './status'
import './gear.css'

export interface StatePillProps {
  state: GearState
  /** Replaces the default label, e.g. "Fällig in 12 Tagen". */
  children?: ReactNode
}

/** A status label with icon and text, so it never relies on color alone. */
export function StatePill({ state, children }: StatePillProps) {
  const look = stateLook[state]
  return (
    <span className={`gear-pill gear-tone-${look.tone}`}>
      <Icon name={look.icon} size={16} />
      <span>{children ?? look.label}</span>
    </span>
  )
}

/** The tonal shape at the start of a gear row. The shape differs per state as well. */
export function StateTile({ state }: { state: GearState }) {
  const look = stateLook[state]
  return (
    <span className={`gear-tile gear-tile-${state} gear-tone-${look.tone}`} aria-hidden="true">
      <Icon name={look.icon} size={22} />
    </span>
  )
}

export interface LoadFailedProps {
  title?: string
  children?: ReactNode
  onRetry: () => void
}

/** A failed load with a way to try again. */
export function LoadFailed({ title = 'Fehler beim Laden', children, onRetry }: LoadFailedProps) {
  return (
    <EmptyState
      icon="error"
      title={title}
      action={
        <Button variant="tonal" icon="refresh" onClick={onRetry}>
          Erneut versuchen
        </Button>
      }
    >
      {children && <p>{children}</p>}
    </EmptyState>
  )
}

/** A link to another site, opened in a new tab. */
export function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="gear-external" href={href} target="_blank" rel="noopener noreferrer">
      <span>{children}</span>
      <Icon name="open-in-new" size={18} />
    </a>
  )
}
