import type { ButtonHTMLAttributes, Ref } from 'react'
import { Icon } from './Icon'
import type { IconName } from './icons'

export interface FabProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  icon: IconName
  /** Accessible name; shown next to the icon when `extended`. */
  label: string
  extended?: boolean
  /** md: 56 px, lg: 96 px. */
  size?: 'md' | 'lg'
  /** Container color: primary (default), secondary, tertiary or surface. */
  tone?: 'primary' | 'secondary' | 'tertiary' | 'surface'
  ref?: Ref<HTMLButtonElement>
}

/** Floating action button for the most important action of a screen. */
export function Fab({
  icon,
  label,
  extended = false,
  size = 'md',
  tone = 'primary',
  className,
  type = 'button',
  ...rest
}: FabProps) {
  const classes = ['fab', `fab-${size}`, `fab-${tone}`, extended ? 'fab-extended' : '', className]
    .filter(Boolean)
    .join(' ')
  return (
    <button
      type={type}
      className={classes}
      aria-label={extended ? undefined : label}
      title={extended ? undefined : label}
      {...rest}
    >
      <Icon name={icon} size={size === 'lg' ? 36 : 24} />
      {extended && <span className="fab-label">{label}</span>}
    </button>
  )
}
