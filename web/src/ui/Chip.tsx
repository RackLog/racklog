import { Icon } from './Icon'
import type { IconName } from './icons'

export interface ChipProps {
  label: string
  /**
   * filter: toggles on and off (pass `selected`). assist: a small action or
   * link (pass `onClick` or `href`).
   */
  variant?: 'filter' | 'assist'
  icon?: IconName
  selected?: boolean
  onClick?: () => void
  href?: string
  disabled?: boolean
}

/** Compact control for filters and quick actions. */
export function Chip({
  label,
  variant = 'assist',
  icon,
  selected = false,
  onClick,
  href,
  disabled,
}: ChipProps) {
  const isFilter = variant === 'filter'
  const classes = ['chip', `chip-${variant}`, isFilter && selected ? 'is-selected' : '']
    .filter(Boolean)
    .join(' ')
  const leading = isFilter && selected ? 'check' : icon
  const content = (
    <>
      {leading && <Icon name={leading} size={18} />}
      <span>{label}</span>
    </>
  )

  if (href !== undefined && !isFilter) {
    return (
      <a className={classes} href={href}>
        {content}
      </a>
    )
  }

  return (
    <button
      type="button"
      className={classes}
      aria-pressed={isFilter ? selected : undefined}
      onClick={onClick}
      disabled={disabled}
    >
      {content}
    </button>
  )
}
