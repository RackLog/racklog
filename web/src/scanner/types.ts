/** A code that was read from an image. */
export interface ScanResult {
  /** The content of the code, trimmed. */
  text: string
  /** The kind of code, e.g. "QRCode" or "DataMatrix". */
  format: string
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
  /** Resolves with null when the image contains no readable code. */
  decode(image: ImageData, effort?: Effort): Promise<ScanResult | null>
  /** Frees workers and other resources. */
  dispose(): void
}
