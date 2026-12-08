/**
 * Sensitive-data guard for text that may leave the office (gaps A1, A2;
 * invariant I-3).
 *
 * Two layers, both deterministic (no model involved):
 *
 * 1. Identity and financial DOCUMENTS are recognised by file name (Aadhaar,
 *    PAN card, passport, ITR, Form 16, salary slips, bank statements, voter ID,
 *    driving licence). They are not read by the assistant, not shown in search
 *    passages, and only admins may open them.
 *
 * 2. Identity NUMBERS inside any other text are masked before the text is sent
 *    to a cloud model or stored: Aadhaar (12 digits, Verhoeff checksum), PAN,
 *    Indian passport numbers and bank account numbers near an account keyword.
 *    Devanagari and other Indian digits are normalised first, so "२३४५..." is
 *    caught too.
 *
 * Known limits (closed in P2/P3 by the ingest classifier with OCR):
 * a scan named "scan001.pdf" is only caught when its text layer has the
 * numbers; a photo of an ID card with no text layer is not caught here.
 */

const ID_DOC_NAME = new RegExp(
  [
    // "aadhar"/"aadhaar" anywhere; "adhar" only at a word start, because
    // "Sahastradhara" (a Dehradun locality in 4,000+ project paths) contains it.
    'aadh?aa?r',
    '(?<![a-z])adh?aa?r',
    'adh?aa?r[ _.-]?card',
    'uidai',
    'e-?aadhaar',
    '\\bpan[ _.-]?card',
    '\\bpan[ _.-]?(no|number|copy)\\b',
    'passport',
    '\\bitr[ _.-]?(v|[0-9])?\\b',
    'income[ _.-]?tax[ _.-]?return',
    'form[ _.-]?16',
    'salary[ _.-]?(slip|certificate|statement)',
    'pay[ _.-]?slip',
    'bank[ _.-]?statement',
    'cancell?ed[ _.-]?cheque',
    'voter[ _.-]?(id|card)',
    '\\bepic\\b',
    'driving[ _.-]?licen[cs]e',
    '\\bdl[ _.-]?copy\\b',
    'आधार',
    'पैन[ _.-]?कार्ड',
    'पासपोर्ट',
  ].join('|'),
  'i',
)

/** True when a file name or path looks like an identity or financial document. */
export function isIdentityDocument(nameOrPath: string | null | undefined): boolean {
  if (!nameOrPath) return false
  const base = nameOrPath.split(/[\\/]/).pop() ?? nameOrPath
  // Folder names count too ("/HR/Aadhaar/scan001.pdf").
  return ID_DOC_NAME.test(base) || ID_DOC_NAME.test(nameOrPath)
}

// ─── Digits ──────────────────────────────────────────────────────────────────

const DIGIT_BLOCKS = [
  0x0966, // Devanagari
  0x09e6, // Bengali
  0x0a66, // Gurmukhi
  0x0ae6, // Gujarati
  0x0b66, // Oriya
  0x0be6, // Tamil
  0x0c66, // Telugu
  0x0ce6, // Kannada
  0x0d66, // Malayalam
  0xff10, // Full-width
]

/** Replace Indian-script and full-width digits with ASCII digits (same length). */
export function normaliseDigits(text: string): string {
  return text.replace(/[०-९০-৯੦-੯૦-૯୦-୯௦-௯౦-౯೦-೯൦-൯０-９]/g, (ch) => {
    const code = ch.charCodeAt(0)
    for (const base of DIGIT_BLOCKS) {
      if (code >= base && code <= base + 9) return String(code - base)
    }
    return ch
  })
}

// ─── Verhoeff (Aadhaar check digit) ──────────────────────────────────────────

const D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
]
const P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
]

export function verhoeffValid(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false
  let c = 0
  const rev = digits.split('').reverse()
  for (let i = 0; i < rev.length; i++) c = D[c][P[i % 8][Number(rev[i])]]
  return c === 0
}

// ─── Masking ─────────────────────────────────────────────────────────────────

export interface MaskResult {
  text: string
  /** Count per kind, for logs and alerts (never the values). */
  found: Record<'aadhaar' | 'pan' | 'passport' | 'bank_account', number>
}

// 12 digits, optionally grouped 4-4-4 with spaces, dots or hyphens; first digit 2-9.
const AADHAAR = /(?<![\d])([2-9]\d{3})[ .-]?(\d{4})[ .-]?(\d{4})(?![\d])/g
// PAN: 5 letters (4th = holder type), 4 digits, 1 letter.
const PAN = /\b[A-Z]{3}[PCHFATBLJG][A-Z]\d{4}[A-Z]\b/g
// Indian passport: 1 letter + 7 digits, only near the word passport.
const PASSPORT = /\b[A-PR-WY][1-9]\d{6}\b/g
const PASSPORT_CONTEXT = /passport|पासपोर्ट/i
// Bank account: 9-18 digits right after an account keyword.
const BANK = /((?:a\/c|acc(?:oun)?t|acct|account\s*(?:no|number)|खाता)[^\d\n]{0,20})(\d[\d -]{7,20}\d)/gi

export function maskSensitive(input: string): MaskResult {
  const found: MaskResult['found'] = { aadhaar: 0, pan: 0, passport: 0, bank_account: 0 }
  if (!input) return { text: input, found }
  let text = normaliseDigits(input)

  text = text.replace(AADHAAR, (m, a: string, b: string, c: string) => {
    if (!verhoeffValid(a + b + c)) return m
    found.aadhaar++
    return '[AADHAAR REMOVED]'
  })
  text = text.replace(PAN, () => {
    found.pan++
    return '[PAN REMOVED]'
  })
  if (PASSPORT_CONTEXT.test(text)) {
    text = text.replace(PASSPORT, () => {
      found.passport++
      return '[PASSPORT NO. REMOVED]'
    })
  }
  text = text.replace(BANK, (m, lead: string, num: string) => {
    const digits = num.replace(/\D/g, '')
    if (digits.length < 9 || digits.length > 18) return m
    found.bank_account++
    return `${lead}[ACCOUNT NO. REMOVED]`
  })
  return { text, found }
}

export function anyFound(found: MaskResult['found']): boolean {
  return Object.values(found).some((n) => n > 0)
}
