import type { CodeSet } from './codes'

/** A point in an image, as fractions of its width and height (0 to 1). */
export interface Point {
  x: number
  y: number
}

/** A code that was read from an image. */
export interface ScanResult {
  /** The content of the code, trimmed. */
  text: string
  /** The kind of code, e.g. "QRCode" or "DataMatrix". */
  format: string
  /** The four corners of the code in the image. */
  corners: Point[]
}

/** What one look at an image found. */
export interface Decoded {
  /** The code that was read, or null. */
  result: ScanResult | null
  /**
   * The corners of a code that was found but could not be read (too small,
   * blurred, damaged), or null. Lets the UI show that something is in view.
   */
  unreadable: Point[] | null
}

/**
 * How much work to put into one image. A camera frame is one of many, so it
 * gets a short look that changes from frame to frame; a photo is the only
 * chance and gets everything.
 */
export type Effort = { kind: 'photo' } | { kind: 'frame'; attempt: number }

/**
 * Finds a code in an image. Implementations can be swapped, e.g. for a
 * commercial SDK, without touching the camera handling or the UI.
 */
export interface Decoder {
  decode(image: ImageData, effort?: Effort): Promise<Decoded>
  /** The kinds of code to look for from the next image on. */
  setCodes(codes: CodeSet): void
  /** Frees workers and other resources. */
  dispose(): void
}
