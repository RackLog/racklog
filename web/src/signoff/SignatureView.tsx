import type { Signature } from '../types'
import { BOX_HEIGHT, BOX_WIDTH, LINE_WIDTH, polylinePoints } from './signature'
import './signOff.css'

export interface SignatureViewProps {
  signature: Signature
  /** Accessible name, e.g. "Unterschrift von Max Muster". */
  title?: string
  className?: string
}

/** The strokes as SVG elements in the box; a stroke of one point is a dot. */
export function SignatureStrokes({ strokes }: { strokes: number[][] }) {
  return (
    <g fill="none" stroke="currentColor" strokeWidth={LINE_WIDTH} strokeLinecap="round" strokeLinejoin="round">
      {strokes.map((stroke, index) =>
        stroke.length >= 4 ? (
          <polyline key={index} points={polylinePoints(stroke)} />
        ) : stroke.length >= 2 ? (
          <circle key={index} cx={stroke[0]} cy={stroke[1]} r={LINE_WIDTH / 2} fill="currentColor" stroke="none" />
        ) : null,
      )}
    </g>
  )
}

/** A drawn signature as an SVG, scaled to the width it is given. */
export function SignatureView({ signature, title = 'Unterschrift', className }: SignatureViewProps) {
  return (
    <svg
      className={['signature-view', className].filter(Boolean).join(' ')}
      viewBox={`0 0 ${BOX_WIDTH} ${BOX_HEIGHT}`}
      role="img"
      aria-label={title}
    >
      <title>{title}</title>
      <SignatureStrokes strokes={signature.strokes} />
    </svg>
  )
}
