import { iconPaths, type IconName } from './icons'

export interface IconProps {
  name: IconName
  /** Pixel size; defaults to 24. */
  size?: number
  /** Uses the filled form where the icon has one, e.g. for the active nav item. */
  filled?: boolean
  /** Makes the icon meaningful to screen readers. Without it, it is decorative. */
  label?: string
  className?: string
}

/** A Material Symbols icon as inline SVG. It takes the current text color. */
export function Icon({ name, size = 24, filled = false, label, className }: IconProps) {
  const paths: readonly string[] = iconPaths[name]
  const d = filled && paths.length > 1 ? paths[1] : paths[0]
  return (
    <svg
      className={className ? `md-icon ${className}` : 'md-icon'}
      width={size}
      height={size}
      viewBox="0 -960 960 960"
      fill="currentColor"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      <path d={d} />
    </svg>
  )
}
