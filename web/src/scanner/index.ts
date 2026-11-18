// Tag scanning: camera codes (QR, Data Matrix) and NFC. This folder has no
// dependency on React or the rest of the app, so it can become its own
// package later.

export { CameraError, openCamera, type Camera, type CameraErrorKind, type ZoomRange } from './camera'
export { createDecoder } from './decoder'
export { decodePhoto, SCAN_AREA } from './frame'
export { nfcSupported, normalizeSerialNumber, readNfcTag } from './nfc'
export { startScanning } from './scanLoop'
export type { Decoder, Effort, ScanResult } from './types'
