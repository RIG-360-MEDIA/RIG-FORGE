import { noHidden } from './letters'

/** Figures as they stand in tables here: "₹ 4,50,000.00", "4.5 lakh", "(1,200)", "12%", "१,२००". Read and written the Indian way. */
export const SIZES: Readonly<Record<string, number>> = { k: 1e3, thousand: 1e3, hazar: 1e3, hazaar: 1e3, million: 1e6, billion: 1e9, 'हज़ार': 1e3, 'हजार': 1e3, l: 1e5, lac: 1e5, lacs: 1e5, lakh: 1e5, lakhs: 1e5, 'लाख': 1e5, karod: 1e7, cr: 1e7, crs: 1e7, crore: 1e7, crores: 1e7, 'करोड़': 1e7 }
const MONEY = '(?:₹|rs\\.?|inr|रु\\.?|रुपये)'
const WHOLE = new RegExp(`^(\\()?\\s*(-|−|–)?\\s*${MONEY}?\\s*(-|−)?\\s*(\\d[\\d,]*(?:\\.\\d+)?|\\.\\d+)\\s*(%|${Object.keys(SIZES).join('|')})?\\s*(?:/-|/=)?\\s*${MONEY}?\\s*\\.?\\s*(\\))?$`, 'iu')

const plain = (s: string): string => noHidden(s.normalize('NFKC')).replace(/[०-९]/g, (c) => String(c.charCodeAt(0) - 0x966)).trim()

/** The figure when a cell holds nothing else. Percent stays as written: "12%" is 12. */
export function amountOf(cell: string): number | null {
  const m = WHOLE.exec(plain(cell))
  if (!m || (m[1] === undefined) !== (m[6] === undefined) || badCommas(m[4]!)) return null
  // "45,200.00 Cr" in a bank statement is money that came in, not crores. Not guessed.
  if (/^cr$/i.test(m[5] ?? '') && /\.\d\d$/.test(m[4]!) && m[4]!.length > 6) return null
  const n = Number(m[4]!.replace(/,/g, '')) * (SIZES[m[5]?.toLowerCase() ?? ''] ?? 1)
  return m[1] || m[2] || m[3] ? -near(n) : near(n)
}
const near = (n: number): number => Number(n.toPrecision(15))

/** Commas are right as 12,34,567 or as 1,234,567 and in no other way. */
const badCommas = (n: string): boolean => n.includes(',') && !/^(?:\d{1,2}(?:,\d{2})*,\d{3}|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(n)

/** Figures in a text that are broken: commas in the wrong place, or two points in an amount of money. */
export function brokenFigures(text: string): string[] {
  const t = plain(text)
  // "1,2,3" and "10,20,30" are lists. A broken amount has at least one group of three, or stands after ₹.
  const commas = [...t.matchAll(new RegExp(`(${MONEY}\\s*)?(?<![\\d.,/-])(\\d+(?:,\\d+)+(?:\\.\\d+)?)(?![\\d/-]|,\\d)`, 'giu'))].filter((m) => badCommas(m[2]!) && (m[1] !== undefined || (/,\d{3}(?:[.,]|$)/.test(m[2]!) && /\d{2},/.test(m[2]!)))).map((m) => m[0].trim())
  const points = [...t.matchAll(new RegExp(`${MONEY}\\s*\\d+(?:[.,]\\d+)*\\.\\d+\\.\\d+`, 'giu'))].map((m) => m[0].trim())
  return [...new Set([...commas, ...points])]
}

/** 12345678.5 as "1,23,45,678.50". Whole figures stay whole. */
export function indian(n: number, decimals = Number.isInteger(n) ? 0 : 2): string {
  const [whole, part] = Math.abs(n).toFixed(decimals).split('.') as [string, string?]
  const head = whole.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',')
  return `${n < 0 && Number(Math.abs(n).toFixed(decimals)) !== 0 ? '-' : ''}${head ? `${head},` : ''}${whole.slice(-3)}${part ? `.${part}` : ''}`
}
