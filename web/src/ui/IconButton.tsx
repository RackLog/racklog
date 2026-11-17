import { forwardRef, type AnchorHTMLAttributes, type ButtonHTMLAttributes } from 'react'
import { Icon } from './Icon'
import type { IconName } from './icons'

export type IconButtonVariant = 'standard' | 'filled' | 'tonal' | 'outlined'

export interface IconButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  icon: IconName
  /** What the button does, for screen readers and as tooltip. */
  label: string
  variant?: IconButtonVariant
  /** 40 px (sm), 48 px (md) or 56 px (lg). The touch target is always at least 48 px. */
  size?: 'sm' | 'md' | 'lg'
  /** For toggle buttons: shows the selected state and sets aria-pressed. */
  selected?: boolean
  href?: string
}

/** A button that shows only an icon. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon, label, variant = 'standard', size = 'md', selected, href, className, type = 'button', ...rest },
  ref,
) {
  const classes = [
    'icon-btn',
    `icon-btn-${variant}`,
    `icon-btn-${size}`,
    selected ? 'is-selected' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ')
  const iconElement = (
    <Icon name={icon} size={size === 'lg' ? 28 : 24} filled={selected} />
  )

  if (href !== undefined) {
    return (
      <a
        href={href}
        className={classes}
        aria-label={label}
        title={label}
        {...(rest as AnchorHTMLAttributes<HTMLAnchorElement>)}
      >
        {iconElement}
      </a>
    )
  }

  return (
    <button
      ref={ref}
      type={type}
      className={classes}
      aria-label={label}
      title={label}
      aria-pressed={selected}
      {...rest}
    >
      {iconElement}
    </button>
  )
})
