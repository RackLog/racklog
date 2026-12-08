import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import type { Signature } from '../types'
import { Button } from '../ui'
import {
  BOX_HEIGHT,
  BOX_WIDTH,
  MAX_POINTS,
  MAX_STROKES,
  clipToBox,
  hasLine,
  insideBox,
  snap,
  type Point,
} from './signature'
import { SignatureStrokes } from './SignatureView'
import './signOff.css'

export interface SignaturePadProps {
  /** The drawing so far; null while nothing is drawn. */
  value: Signature | null
  /** Called with each change; null after "Löschen". */
  onChange: (value: Signature | null) => void
  /** Accessible name of the drawing area. Default "Unterschrift". */
  label?: string
  disabled?: boolean
}

/** Points closer than this to the one before (in box units) are left out. */
const MIN_STEP = 4

const countPoints = (strokes: number[][]): number => strokes.reduce((sum, stroke) => sum + stroke.length / 2, 0)

/** What is drawn, as the Signature to hand out: null without a line. */
const toSignature = (strokes: number[][]): Signature | null =>
  hasLine(strokes) ? { strokes: strokes.map((stroke) => [...stroke]) } : null

/**
 * A field to sign in with a finger, pen or mouse, 5:2, with a button that
 * clears it. Produces a Signature (box 1000 × 400).
 */
export function SignaturePad({ value, onChange, label = 'Unterschrift', disabled = false }: SignaturePadProps) {
  // The strokes drawn here, including dots and the stroke being drawn. The
  // ref is the truth during a gesture; the state renders it.
  const [initial] = useState(() => value?.strokes.map((stroke) => [...stroke]) ?? [])
  const strokesRef = useRef<number[][]>(initial)
  const [strokes, setStrokes] = useState<number[][]>(initial)
  // The value last handed to onChange, to tell it from a change by the parent.
  const emitted = useRef<Signature | null>(value)
  const gesture = useRef<{
    pointerId: number
    /** The last point of the pointer, unrounded and maybe outside the box. */
    last: Point
    /** Whether the last point lay in the box, so the open stroke continues. */
    inside: boolean
  } | null>(null)
  const points = useRef(countPoints(initial))
  const [full, setFull] = useState(false)

  // Take over a value set by the parent, e.g. null to start again.
  useEffect(() => {
    if (value === emitted.current) return
    emitted.current = value
    strokesRef.current = value?.strokes.map((stroke) => [...stroke]) ?? []
    points.current = countPoints(strokesRef.current)
    gesture.current = null
    setStrokes(strokesRef.current)
    setFull(false)
  }, [value])

  function emit() {
    const signature = toSignature(strokesRef.current)
    emitted.current = signature
    onChange(signature)
  }

  /** The pointer's position in box units; may lie outside the box. */
  function boxPoint(event: { clientX: number; clientY: number }, area: Element): Point {
    const rect = area.getBoundingClientRect()
    return {
      x: ((event.clientX - rect.left) / rect.width) * BOX_WIDTH,
      y: ((event.clientY - rect.top) / rect.height) * BOX_HEIGHT,
    }
  }

  /** Starts a stroke at p. False when the limits allow no more. */
  function startStroke(p: Point): boolean {
    if (strokesRef.current.length >= MAX_STROKES || points.current >= MAX_POINTS) {
      setFull(true)
      return false
    }
    strokesRef.current = [...strokesRef.current, [...snap(p)]]
    points.current += 1
    return true
  }

  /** Adds p to the open stroke, unless it lies on the point before. */
  function addPoint(p: Point, keepClose = false) {
    const list = strokesRef.current
    const stroke = list[list.length - 1]
    if (!stroke) return
    const [x, y] = snap(p)
    const dx = x - stroke[stroke.length - 2]
    const dy = y - stroke[stroke.length - 1]
    if (dx === 0 && dy === 0) return
    if (!keepClose && dx * dx + dy * dy < MIN_STEP * MIN_STEP) return
    if (points.current >= MAX_POINTS) {
      setFull(true)
      return
    }
    points.current += 1
    strokesRef.current = [...list.slice(0, -1), [...stroke, x, y]]
  }

  /** Follows the pointer to p; the parts outside the box are cut off. */
  function moveTo(p: Point) {
    const g = gesture.current
    if (!g) return
    const from = g.last
    g.last = p
    if (g.inside && insideBox(p)) {
      addPoint(p)
      return
    }
    const part = clipToBox(from, p)
    if (!part) return
    const [enter, leave] = part
    if (g.inside) {
      // Leaves the box: end the stroke at the edge.
      addPoint(leave, true)
      g.inside = false
    } else if (startStroke(enter)) {
      // Comes back into the box, or crosses it: a new stroke from the edge.
      addPoint(leave, true)
      g.inside = insideBox(p)
    }
  }

  function handleDown(event: ReactPointerEvent<SVGSVGElement>) {
    if (disabled || gesture.current || !event.isPrimary || event.button !== 0) return
    event.preventDefault()
    const p = boxPoint(event, event.currentTarget)
    if (!startStroke(p)) return
    event.currentTarget.setPointerCapture(event.pointerId)
    gesture.current = { pointerId: event.pointerId, last: p, inside: true }
    setStrokes(strokesRef.current)
  }

  function handleMove(event: ReactPointerEvent<SVGSVGElement>) {
    const g = gesture.current
    if (!g || event.pointerId !== g.pointerId) return
    const area = event.currentTarget
    // Coalesced events keep fast strokes smooth where the browser has them.
    const events = event.nativeEvent.getCoalescedEvents?.() ?? []
    for (const e of events.length ? events : [event]) moveTo(boxPoint(e, area))
    setStrokes(strokesRef.current)
  }

  /** Lifting, cancelling or losing the pointer all end the stroke; what was drawn stays. */
  function handleEnd(event: ReactPointerEvent<SVGSVGElement>) {
    const g = gesture.current
    if (!g || event.pointerId !== g.pointerId) return
    if (event.type === 'pointerup') moveTo(boxPoint(event, event.currentTarget))
    // Keep the very last point even when it lies close to the one before.
    if (g.inside && insideBox(g.last)) addPoint(g.last, true)
    gesture.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    setStrokes(strokesRef.current)
    emit()
  }

  function clear() {
    strokesRef.current = []
    points.current = 0
    gesture.current = null
    setStrokes([])
    setFull(false)
    emit()
  }

  const empty = strokes.length === 0

  return (
    <div className={disabled ? 'signature-pad is-disabled' : 'signature-pad'}>
      <div className="signature-pad-area">
        <svg
          className="signature-pad-canvas"
          viewBox={`0 0 ${BOX_WIDTH} ${BOX_HEIGHT}`}
          role="img"
          aria-label={label}
          aria-disabled={disabled || undefined}
          onPointerDown={handleDown}
          onPointerMove={handleMove}
          onPointerUp={handleEnd}
          onPointerCancel={handleEnd}
          onLostPointerCapture={handleEnd}
          onContextMenu={(event) => event.preventDefault()}
        >
          <line className="signature-pad-baseline" x1={60} y1={310} x2={940} y2={310} />
          <SignatureStrokes strokes={strokes} />
        </svg>
        {empty && (
          <span className="signature-pad-placeholder" aria-hidden="true">
            Hier mit dem Finger unterschreiben
          </span>
        )}
      </div>
      <div className="signature-pad-actions">
        <p className="signature-pad-note">
          {full ? 'Mehr passt nicht in das Feld. Lösche es, um neu zu unterschreiben.' : label}
        </p>
        <Button variant="text" size="sm" icon="delete" onClick={clear} disabled={disabled || empty}>
          Löschen
        </Button>
      </div>
    </div>
  )
}
