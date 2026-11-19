import type { ReactNode } from 'react'
import type { GearCategory } from '../../types'
import { Icon } from '../../ui'

/**
 * One plain line drawing per gear category, on a 24 × 24 grid. Material
 * Symbols has nothing for climbing gear, so these are drawn here. 'other'
 * has no drawing of its own and falls back to the generic symbol.
 */
const drawings: Partial<Record<GearCategory, ReactNode>> = {
  // Waist belt, belay loop and two leg loops.
  harness: (
    <>
      <ellipse cx="12" cy="6.5" rx="8" ry="2.5" />
      <path d="M12 9v3.5M12 12.5l-3 1M12 12.5l3 1" />
      <ellipse cx="7.5" cy="17" rx="3" ry="4" />
      <ellipse cx="16.5" cy="17" rx="3" ry="4" />
    </>
  ),
  // A hard hat: shell, brim and the two ribs on top.
  helmet: <path d="M4 16a8 8 0 0 1 16 0M2.5 16h19M10 8.3V12M14 8.3V12" />,
  // Two connectors with an energy absorber between them.
  lanyard: (
    <>
      <circle cx="4.5" cy="12" r="2.5" />
      <rect x="9" y="9" width="6" height="6" rx="1.5" />
      <circle cx="19.5" cy="12" r="2.5" />
      <path d="M7 12h2M15 12h2" />
    </>
  ),
  // A device travelling on a vertical line, with its attachment eye.
  fall_arrester: (
    <>
      <path d="M10 2v6M10 16v6M14 12h2" />
      <rect x="6" y="8" width="8" height="8" rx="2" />
      <circle cx="18.5" cy="12" r="2.5" />
    </>
  ),
  // A length of rope lying in bends.
  rope: <path d="M8 2c0 3.5 8 3.5 8 7s-8 3.5-8 7 8 3 8 6" />,
  // A sewn loop with its bar tack.
  sling: (
    <>
      <rect x="8" y="2.5" width="8" height="19" rx="4" />
      <path d="M8 11h8M8 13.5h8" />
    </>
  ),
  // A carabiner with the gate slightly open.
  connector: <path d="M8 8a5 5 0 0 1 10 0v8a5 5 0 0 1-10 0M8 16l2.5-7" />,
  // A figure eight.
  descender: (
    <>
      <circle cx="12" cy="8" r="5.5" />
      <circle cx="12" cy="17.5" r="4" />
    </>
  ),
  // A handled rope clamp on its rope.
  ascender: <path d="M7 2v20M7 4h5a5 5 0 0 1 5 5v9a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2v-7H7" />,
  // A tube with two slots and its keeper loop.
  belay_device: (
    <>
      <rect x="5" y="4" width="14" height="9" rx="2.5" />
      <path d="M12 4v9M8 13v3a4 4 0 0 0 8 0v-3" />
    </>
  ),
  // A housing with its drum and the webbing coming out below.
  auto_belay: (
    <>
      <rect x="5" y="2.5" width="14" height="11" rx="3" />
      <circle cx="12" cy="8" r="2.5" />
      <path d="M12 13.5v4" />
      <circle cx="12" cy="19.5" r="2" />
    </>
  ),
  // A sheave with the rope running over it.
  pulley: (
    <>
      <path d="M12 2v2M6 10v11M18 10v11" />
      <circle cx="12" cy="10" r="6" />
      <circle cx="12" cy="10" r="1.5" />
    </>
  ),
  // An eye bolt set in a surface.
  anchor: (
    <>
      <circle cx="12" cy="8" r="4.5" />
      <path d="M12 12.5V20M5 20h14" />
    </>
  ),
  // The cross of first aid.
  rescue: <path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z" />,
  // A Y-shaped lanyard: two arms, one absorber.
  via_ferrata: (
    <>
      <circle cx="5" cy="5" r="2.5" />
      <circle cx="19" cy="5" r="2.5" />
      <path d="M6.8 6.8L12 12l5.2-5.2M12 12v2" />
      <rect x="9.5" y="14" width="5" height="7.5" rx="1.5" />
    </>
  ),
}

export interface CategoryIconProps {
  category: GearCategory | ''
  /** Pixel size; defaults to 24. */
  size?: number
  className?: string
}

/** The drawing for a gear category. Decorative: the label is always shown next to it. */
export function CategoryIcon({ category, size = 24, className }: CategoryIconProps) {
  const drawing = category ? drawings[category] : undefined
  if (!drawing) return <Icon name="category" size={size} className={className} />
  return (
    <svg
      className={className ? `md-icon ${className}` : 'md-icon'}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {drawing}
    </svg>
  )
}
