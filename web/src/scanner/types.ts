/** A code that was read from an image. */
export interface ScanResult {
  /** The content of the code, trimmed. */
  text: string
  /** The kind of code, e.g. "QRCode" or "DataMatrix". */
  format: string
}

/**
 * Finds a code in an image. Implementations can be swapped, e.g. for a
 * commercial SDK, without touching the camera handling or the UI.
 */
export interface Decoder {
  /** Resolves with null when the image contains no readable code. */
  decode(image: ImageData): Promise<ScanResult | null>
  /** Frees workers and other resources. */
  dispose(): void
}
