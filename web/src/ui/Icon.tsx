import { iconPaths, strokeIcons, type IconName } from './icons'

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

/** An icon as inline SVG: Material Symbols, or one of RackLog's own line icons. It takes the current text color. */
export function Icon({ name, size = 24, filled = false, label, className }: IconProps) {
  const shared = {
    className: className ? `md-icon ${className}` : 'md-icon',
    width: size,
    height: size,
    role: label ? 'img' : undefined,
    'aria-label': label,
    'aria-hidden': label ? undefined : true,
    focusable: 'false',
  } as const

  if (name in strokeIcons) {
    const icon = strokeIcons[name as keyof typeof strokeIcons]
    return (
      <svg
        {...shared}
        viewBox={icon.viewBox}
        fill="none"
        stroke="currentColor"
        // An outline has no filled form; the active state is a heavier line.
        strokeWidth={filled ? icon.width * 1.35 : icon.width}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {icon.paths.map((d) => (
          <path key={d} d={d} />
        ))}
      </svg>
    )
  }

  const paths: readonly string[] = iconPaths[name as keyof typeof iconPaths]
  const d = filled && paths.length > 1 ? paths[1] : paths[0]
  return (
    <svg {...shared} viewBox="0 -960 960 960" fill="currentColor">
      <path d={d} />
    </svg>
  )
}
