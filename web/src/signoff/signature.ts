// The box a signature is drawn in, and the limits the server sets on it
// (see Signature in types.ts).

/** Width and height of the box; 5:2. */
export const BOX_WIDTH = 1000
export const BOX_HEIGHT = 400
export const MAX_STROKES = 200
export const MAX_POINTS = 10000
/** Width of a line in box units, about 2 px on a phone. */
export const LINE_WIDTH = 7

/** A stroke as "x0,y0 x1,y1 …" for an SVG polyline. */
export function polylinePoints(stroke: number[]): string {
  const parts: string[] = []
  for (let i = 0; i + 1 < stroke.length; i += 2) parts.push(`${stroke[i]},${stroke[i + 1]}`)
  return parts.join(' ')
}

/** Whether the strokes make a signature the server takes: one line of two points or more. */
export const hasLine = (strokes: number[][]): boolean => strokes.some((stroke) => stroke.length >= 4)

export interface Point {
  x: number
  y: number
}

export const insideBox = (p: Point): boolean => p.x >= 0 && p.x <= BOX_WIDTH && p.y >= 0 && p.y <= BOX_HEIGHT

/**
 * The part of the segment from a to b that lies in the box, or null
 * (Liang–Barsky).
 */
export function clipToBox(a: Point, b: Point): [Point, Point] | null {
  const dx = b.x - a.x
  const dy = b.y - a.y
  let t0 = 0
  let t1 = 1
  const edges: [number, number][] = [
    [-dx, a.x],
    [dx, BOX_WIDTH - a.x],
    [-dy, a.y],
    [dy, BOX_HEIGHT - a.y],
  ]
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return null
      continue
    }
    const t = q / p
    if (p < 0) {
      if (t > t1) return null
      if (t > t0) t0 = t
    } else {
      if (t < t0) return null
      if (t < t1) t1 = t
    }
  }
  return [
    { x: a.x + t0 * dx, y: a.y + t0 * dy },
    { x: a.x + t1 * dx, y: a.y + t1 * dy },
  ]
}

/** A point rounded to whole box units and kept inside the box. */
export const snap = (p: Point): [number, number] => [
  Math.min(BOX_WIDTH, Math.max(0, Math.round(p.x))),
  Math.min(BOX_HEIGHT, Math.max(0, Math.round(p.y))),
]
