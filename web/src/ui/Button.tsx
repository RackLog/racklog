import type { AnchorHTMLAttributes, ButtonHTMLAttributes } from 'react'
import { Icon } from './Icon'
import { buttonClass, type ButtonSize, type ButtonVariant } from './buttonClass'
import type { IconName } from './icons'

export type { ButtonSize, ButtonVariant }

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  /** Shows the button as working and blocks further clicks. */
  busy?: boolean
  /** Icon before the label. */
  icon?: IconName
  /** Icon after the label, e.g. a chevron. */
  trailingIcon?: IconName
  /** Renders a link that looks like a button. */
  href?: string
}

export function Button({
  variant = 'filled',
  size = 'md',
  busy = false,
  icon,
  trailingIcon,
  href,
  type = 'button',
  disabled,
  className,
  children,
  ...rest
}: ButtonProps) {
  const classes = [buttonClass(variant, size), className].filter(Boolean).join(' ')
  const iconSize = size === 'xl' ? 28 : size === 'lg' ? 24 : 20
  const content = (
    <>
      {busy ? (
        <span className="btn-spinner" aria-hidden="true" />
      ) : (
        icon && <Icon name={icon} size={iconSize} />
      )}
      {children !== undefined && children !== null && children !== false && (
        <span className="btn-label">{children}</span>
      )}
      {trailingIcon && <Icon name={trailingIcon} size={iconSize} />}
    </>
  )

  if (href !== undefined) {
    return (
      <a
        href={href}
        className={classes}
        {...(rest as AnchorHTMLAttributes<HTMLAnchorElement>)}
      >
        {content}
      </a>
    )
  }

  return (
    <button
      type={type}
      className={classes}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      {...rest}
    >
      {content}
    </button>
  )
}
