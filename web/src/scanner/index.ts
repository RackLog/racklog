// Tag scanning: camera codes (QR, Data Matrix, optionally linear barcodes)
// and NFC. This folder has no dependency on React or the rest of the app, so
// it can become its own package later.

export {
  CameraError,
  listCameras,
  nextCamera,
  openCamera,
  rememberCamera,
  rememberedCamera,
  type Camera,
  type CameraErrorKind,
  type OpenCameraOptions,
  type ZoomRange,
} from './camera'
export { rememberCodes, rememberedCodes, type CodeSet } from './codes'
export { createDecoder } from './decoder'
export { decodePhoto, SCAN_AREA } from './frame'
export { nfcSupported, normalizeSerialNumber, readNfcTag, watchNfcTags } from './nfc'
export { createRepeatGuard, type RepeatGuard, type RepeatGuardOptions } from './repeatGuard'
export {
  startContinuousScanning,
  startScanning,
  type ContinuousOptions,
  type ScanOptions,
  type Sighting,
} from './scanLoop'
export type { Decoded, Decoder, Effort, Point, ScanResult } from './types'
