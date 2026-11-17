import type { ReactNode } from 'react'
import { Icon } from './Icon'
import type { IconName } from './icons'

export type BadgeVariant = 'neutral' | 'success' | 'warning' | 'danger' | 'primary'

export interface BadgeProps {
  variant?: BadgeVariant
  /** Optional icon before the text. */
  icon?: IconName
  children: ReactNode
}

/** A small tonal status label, e.g. "Überfällig". */
export function Badge({ variant = 'neutral', icon, children }: BadgeProps) {
  return (
    <span className={`badge badge-${variant}`}>
      {icon && <Icon name={icon} size={14} />}
      {children}
    </span>
  )
}
