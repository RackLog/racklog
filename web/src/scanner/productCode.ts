// What a manufacturer's code on a piece of gear says about it, above all its
// serial number, so that scanning the code finds the piece by the serial
// number stored with it. The same rules as backend/productcode, tested with
// the same cases (backend/productcode/testdata/codes.json, run by
// e2e/product-code.spec.ts).
//
// Known: GS1 element strings, as the scanner shows them ("(01)…(21)…") and
// raw with group separators; GS1 Digital Link URLs; the codes of SKYLOTEC
// ("//<part>++<serial>++<MM/YYYY>++<EAN>"). Strict on purpose: anything else,
// or a wrong check digit, says nothing, because a scan records an inspection
// on the piece it finds.

export interface ProductCode {
  format: 'gs1' | 'skylotec'
  serial: string
  /** 14 digits. */
  gtin: string
  batch: string
  /** The manufacturer's part number. */
  part: string
  /** The month of manufacture, YYYY-MM. */
  produced: string
}

/** What code says, or null for anything that is not a known format. */
export function parseProductCode(code: string): ProductCode | null {
  if (code.startsWith('(')) return fromGS1(parseBracketed(code))
  if (code.startsWith('//')) return parseSkylotec(code)
  if (/^https?:\/\//i.test(code)) return fromGS1(parseDigitalLink(code))
  return fromGS1(parseRaw(code))
}

/** The serial number in code, or ''. */
export const productSerial = (code: string): string => parseProductCode(code)?.serial ?? ''

const GROUP_SEPARATOR = '\x1d'

type Element = { ai: string; data: string }

const TWO_DIGITS = new Set(
  '00 01 02 03 10 11 12 13 15 16 17 20 21 22 30 37 90 91 92 93 94 95 96 97 98 99'.split(' '),
)
const THREE_DIGITS = new Set('23 24 25 40 41 42 71'.split(' '))
const FOUR_DIGITS = new Set('31 32 33 34 35 36 39 43 70 72 80 81 82'.split(' '))

/** How many digits the identifiers starting with prefix have; 0 for unused ones. */
function aiDigits(prefix: string): number {
  if (TWO_DIGITS.has(prefix)) return 2
  if (THREE_DIGITS.has(prefix)) return 3
  if (FOUR_DIGITS.has(prefix)) return 4
  return 0
}

const FIXED: Record<string, number> = {
  '00': 18,
  '01': 14,
  '02': 14,
  '03': 14,
  '11': 6,
  '12': 6,
  '13': 6,
  '15': 6,
  '16': 6,
  '17': 6,
  '20': 2,
  '31': 6,
  '32': 6,
  '33': 6,
  '34': 6,
  '35': 6,
  '36': 6,
  '41': 13,
}

/** The length of the data of ai when GS1 fixes it (digits only), else 0. */
const fixedLength = (ai: string): number => FIXED[ai.slice(0, 2)] ?? 0

const maxLength = (ai: string): number =>
  ai === '10' || ai === '21' || ai === '22' ? 20 : ai.startsWith('9') ? 90 : 30

// The characters GS1 allows in data, without the brackets of the scanner's form.
const GS1_CHARACTERS = /^[!"%&'*+,\-./0-9:;<=>?A-Z_a-z]+$/
const DIGITS = /^\d+$/

function valid(ai: string, data: string): boolean {
  const fixed = fixedLength(ai)
  if (fixed > 0) return data.length === fixed && DIGITS.test(data)
  return data.length <= maxLength(ai) && GS1_CHARACTERS.test(data)
}

const BRACKETED = /^\((\d{2,4})\)([^()]*)/

/** The form the scanner shows: "(01)04012345678901(21)A1". */
function parseBracketed(code: string): Element[] | null {
  const list: Element[] = []
  let rest = code
  while (rest !== '') {
    const m = BRACKETED.exec(rest)
    if (!m || aiDigits(m[1].slice(0, 2)) !== m[1].length || !valid(m[1], m[2])) return null
    list.push({ ai: m[1], data: m[2] })
    rest = rest.slice(m[0].length)
  }
  return list
}

// GS1-128, GS1 DataMatrix, GS1 QR code, GS1 DataBar and GS1 DotCode.
const GS1_SYMBOLOGIES = [']C1', ']d2', ']Q3', ']e0', ']J1']

/**
 * An element string without brackets. It needs a group separator or a GS1
 * symbology identifier to tell it from a number that only looks like one.
 */
function parseRaw(code: string): Element[] | null {
  let rest = code
  if (code.startsWith(']')) {
    const id = GS1_SYMBOLOGIES.find((s) => code.startsWith(s))
    if (!id) return null
    rest = code.slice(id.length)
  } else if (!code.includes(GROUP_SEPARATOR)) {
    return null
  }
  if (rest.startsWith(GROUP_SEPARATOR)) rest = rest.slice(1)

  const list: Element[] = []
  while (rest !== '') {
    if (rest.length < 2) return null
    const n = aiDigits(rest.slice(0, 2))
    if (n === 0 || rest.length < n || !DIGITS.test(rest.slice(0, n))) return null
    const ai = rest.slice(0, n)
    rest = rest.slice(n)
    let data: string
    const fixed = fixedLength(ai)
    if (fixed > 0) {
      if (rest.length < fixed) return null
      data = rest.slice(0, fixed)
      rest = rest.slice(fixed)
    } else {
      const end = rest.indexOf(GROUP_SEPARATOR)
      data = end >= 0 ? rest.slice(0, end) : rest
      rest = end >= 0 ? rest.slice(end) : ''
    }
    if (data === '' || !valid(ai, data)) return null
    list.push({ ai, data })
    if (rest.startsWith(GROUP_SEPARATOR)) rest = rest.slice(1)
  }
  return list
}

const QUALIFIER_RANK: Record<string, number> = { '22': 1, '10': 2, '21': 3 }

/**
 * A GS1 Digital Link URL: a path that ends in /01/<GTIN>, optionally followed
 * by /22/…, /10/… and /21/… in that order. Of the query only the date of
 * manufacture (11) is read.
 */
function parseDigitalLink(code: string): Element[] | null {
  let url: URL
  try {
    url = new URL(code)
  } catch {
    return null
  }
  if (url.host === '') return null
  const segments = url.pathname.replace(/^\/+|\/+$/g, '').split('/')
  const start = segments.findIndex((s, i) => s === '01' && i + 1 < segments.length)
  if (start < 0 || (segments.length - start) % 2 !== 0) return null

  let gtin = segments[start + 1]
  if ([8, 12, 13].includes(gtin.length)) gtin = gtin.padStart(14, '0')
  const list: Element[] = [{ ai: '01', data: gtin }]
  // Each qualifier at most once and in the order GS1 gives them.
  let last = 0
  for (let i = start + 2; i < segments.length; i += 2) {
    const rank = QUALIFIER_RANK[segments[i]] ?? 0
    let data: string
    try {
      data = decodeURIComponent(segments[i + 1])
    } catch {
      return null
    }
    if (rank <= last) return null
    list.push({ ai: segments[i], data })
    last = rank
  }
  const made = url.searchParams.get('11')
  if (made) list.push({ ai: '11', data: made })
  return list.every((e) => valid(e.ai, e.data)) ? list : null
}

function fromGS1(list: Element[] | null): ProductCode | null {
  if (!list || list.length === 0) return null
  const code: ProductCode = { format: 'gs1', serial: '', gtin: '', batch: '', part: '', produced: '' }
  const seen = new Set<string>()
  for (const { ai, data } of list) {
    if (seen.has(ai)) return null
    seen.add(ai)
    if (ai === '01') {
      if (!checkDigitOK(data)) return null
      code.gtin = data
    } else if (ai === '10') {
      code.batch = data
    } else if (ai === '21') {
      code.serial = data
    } else if (ai === '11') {
      const month = Number(data.slice(2, 4))
      if (month < 1 || month > 12) return null
      code.produced = `20${data.slice(0, 2)}-${data.slice(2, 4)}`
    }
  }
  return code
}

const SKYLOTEC = /^\/\/([^+]+)\+\+([0-9A-Za-z][0-9A-Za-z-]*)\+\+(?:(0[1-9]|1[0-2])\/)?((?:19|20)\d\d)\+\+(\d{13})$/

/** "//A-041++123456-001++10/2020++4012345000016": part, serial, month or year, EAN. */
function parseSkylotec(code: string): ProductCode | null {
  const m = SKYLOTEC.exec(code)
  if (!m || !checkDigitOK(m[5])) return null
  return {
    format: 'skylotec',
    serial: m[2],
    gtin: '0' + m[5],
    batch: '',
    part: m[1],
    produced: m[3] ? `${m[4]}-${m[3]}` : '',
  }
}

/** Whether the last digit of a GTIN or EAN is right. */
function checkDigitOK(number: string): boolean {
  if (!DIGITS.test(number)) return false
  let sum = 0
  for (let i = number.length - 2; i >= 0; i--) {
    sum += Number(number[i]) * ((number.length - 2 - i) % 2 === 0 ? 3 : 1)
  }
  return (10 - (sum % 10)) % 10 === Number(number[number.length - 1])
}
