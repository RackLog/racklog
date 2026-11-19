import type { Sight } from './sight'

/** Outlines the code the scanner sees. Goes on top of the video, in the same box. */
export function SightOverlay({ sight }: { sight: Sight | null }) {
  if (!sight) return null
  return (
    <svg className={`scan-sight is-${sight.kind}`} aria-hidden="true">
      <polygon points={sight.points} />
    </svg>
  )
}
