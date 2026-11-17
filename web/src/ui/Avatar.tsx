import { useMemo, type CSSProperties } from 'react'
import { avatarColors } from './colorScheme'

export interface AvatarProps {
  /** The initials are taken from it; also used as the accessible name when `label` is not set. */
  name: string
  /** A "#rrggbb" seed. Without it, a hue is derived from the name. */
  color?: string | null
  /** sm 32, md 40, lg 56, xl 80 px. */
  size?: 'sm' | 'md' | 'lg' | 'xl'
  /** circle for people, square (rounded) for organizations. */
  shape?: 'circle' | 'square'
  /** Hides it from screen readers when the name is shown next to it anyway. */
  decorative?: boolean
}

/** Up to two initials: "Alpenverein Sektion Nord" → "AS". */
function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return '?'
  const letters = words.length === 1 ? [...words[0]].slice(0, 2) : [words[0][0], words[1][0]]
  return letters.join('').toUpperCase()
}

/** Initials on a tonal shape in the color of a person or an organization. */
export function Avatar({ name, color, size = 'md', shape = 'circle', decorative = false }: AvatarProps) {
  const style = useMemo(() => {
    const c = avatarColors(color ?? null, name)
    return {
      '--avatar-light-bg': c.lightBg,
      '--avatar-light-fg': c.lightFg,
      '--avatar-dark-bg': c.darkBg,
      '--avatar-dark-fg': c.darkFg,
    } as CSSProperties
  }, [color, name])

  return (
    <span
      className={`avatar avatar-${size} avatar-${shape}`}
      style={style}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : name}
      aria-hidden={decorative || undefined}
    >
      {initials(name)}
    </span>
  )
}
