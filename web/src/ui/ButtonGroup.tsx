import type { ReactNode } from 'react'
import { Icon } from './Icon'
import type { IconName } from './icons'

export interface ButtonGroupOption<T extends string | number> {
  value: T
  label: string
  icon?: IconName
  disabled?: boolean
}

export interface ButtonGroupProps<T extends string | number> {
  /** Describes the group for screen readers. */
  label: string
  /**
   * connected: buttons share one shape, like a segmented control.
   * standard: separate buttons with a small gap.
   */
  variant?: 'connected' | 'standard'
  size?: 'sm' | 'md'
  /** Free content, usually <Button>s. Ignored when `options` is given. */
  children?: ReactNode
  /** Turns the group into a single-select control. */
  options?: ButtonGroupOption<T>[]
  value?: T | null
  onChange?: (value: T) => void
  /** Stretches the group to the full width. */
  fullWidth?: boolean
}

/**
 * A row of related buttons. With `options`, `value` and `onChange` it is a
 * single-select segmented control: the selected button is filled and morphs
 * into a full pill. There is no check mark, so labels do not jump sideways.
 */
export function ButtonGroup<T extends string | number>({
  label,
  variant = 'connected',
  size = 'md',
  children,
  options,
  value,
  onChange,
  fullWidth = false,
}: ButtonGroupProps<T>) {
  const classes = [
    'btn-group',
    `btn-group-${variant}`,
    `btn-group-${size}`,
    fullWidth ? 'btn-group-full' : '',
  ]
    .filter(Boolean)
    .join(' ')

  if (!options) {
    return (
      <div className={classes} role="group" aria-label={label}>
        {children}
      </div>
    )
  }

  return (
    <div className={classes} role="radiogroup" aria-label={label}>
      {options.map((option) => {
        const selected = option.value === value
        return (
          <button
            key={String(option.value)}
            type="button"
            role="radio"
            aria-checked={selected}
            className={selected ? 'btn-group-item is-selected' : 'btn-group-item'}
            disabled={option.disabled}
            // Only the selected option is in the tab order; arrows move inside.
            tabIndex={selected || (value === null || value === undefined) ? 0 : -1}
            onClick={() => onChange?.(option.value)}
            onKeyDown={(event) => {
              const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0
              if (!step) return
              event.preventDefault()
              const enabled = options.filter((o) => !o.disabled)
              const index = enabled.findIndex((o) => o.value === option.value)
              const next = enabled[(index + step + enabled.length) % enabled.length]
              onChange?.(next.value)
              const buttons = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('button')
              buttons?.[options.indexOf(next)]?.focus()
            }}
          >
            {option.icon && <Icon name={option.icon} size={18} />}
            <span>{option.label}</span>
          </button>
        )
      })}
    </div>
  )
}
