export interface LoadingIndicatorProps {
  /** Announced to screen readers. */
  label?: string
  /** 24 to 96 px; defaults to 48. */
  size?: number
  /** Puts the shape on a tonal circle, for use on busy backgrounds. */
  contained?: boolean
}

/**
 * The expressive loading indicator: a shape that keeps morphing between
 * soft polygons while it turns. For waits under about five seconds.
 */
export function LoadingIndicator({ label = 'Lädt …', size = 48, contained = false }: LoadingIndicatorProps) {
  return (
    <span
      className={contained ? 'loading-indicator is-contained' : 'loading-indicator'}
      style={{ width: size, height: size }}
      role="progressbar"
      aria-label={label}
    >
      <span className="loading-indicator-shape" />
    </span>
  )
}

export interface ProgressProps {
  /** 0 to 1. Leave out for an indeterminate bar. */
  value?: number
  label?: string
  /** The wavy track of Material 3 Expressive. */
  wavy?: boolean
}

/** Linear progress indicator. */
export function Progress({ value, label = 'Fortschritt', wavy = false }: ProgressProps) {
  const determinate = value !== undefined
  const percent = determinate ? Math.round(Math.min(1, Math.max(0, value)) * 100) : undefined
  const classes = ['progress', wavy ? 'is-wavy' : '', determinate ? '' : 'is-indeterminate']
    .filter(Boolean)
    .join(' ')
  return (
    <div
      className={classes}
      role="progressbar"
      aria-label={label}
      aria-valuemin={determinate ? 0 : undefined}
      aria-valuemax={determinate ? 100 : undefined}
      aria-valuenow={percent}
      style={determinate ? { ['--progress' as string]: `${percent}%` } : undefined}
    >
      <span className="progress-active" />
      <span className="progress-track" />
    </div>
  )
}
