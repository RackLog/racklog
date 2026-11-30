// Which kinds of code the scanner looks for, remembered on this device.

/**
 * '2d': QR and Data Matrix codes only, what is found on PPE. '2d+1d': also
 * linear barcodes (Code 128, EAN …), e.g. for gear labelled by a shop or
 * an older inventory system. Fewer kinds means faster reading and fewer
 * misreads, so linear barcodes are off unless asked for.
 */
export type CodeSet = '2d' | '2d+1d'

const CODES_KEY = 'racklog.scanCodes'

/** The kinds of code chosen last on this device, else '2d'. */
export function rememberedCodes(): CodeSet {
  try {
    return localStorage.getItem(CODES_KEY) === '2d+1d' ? '2d+1d' : '2d'
  } catch {
    return '2d'
  }
}

/** Remembers the kinds of code on this device for the next decoder. */
export function rememberCodes(codes: CodeSet): void {
  try {
    localStorage.setItem(CODES_KEY, codes)
  } catch {
    // Storage blocked: the choice lasts until the page is closed.
  }
}
