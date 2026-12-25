/**
 * Where amounts stand in a sentence and how much each one is: "1.5 lakh", "₹1,50,000", "150000" and "1.5 L" are one amount,
 * "1.5 crore" is another. How a figure is read comes from amounts.ts; here only its place in the text is found, and what
 * makes it doubtful. A doubtful one is shown to the person and never changed by itself.
 */
import { amountOf, indian, SIZES } from './amounts'

export interface Amount {
  from: number; to: number
  /** Where its first figure ends: "1.5" of "1.5 lakh". */
  figureTo: number
  /** The amount in plain figures, such as 150000. Null: it cannot be told what is meant. */
  key: string | null
  /** 100000 for lakh, 1 for a plain figure. */
  size: number
  /** "2 crore 50 lakh": more than one part. */
  joined: boolean
  /** It may be a part of something larger, or of a range. */
  doubt: boolean
  /** Only a letter says how large it is, and no ₹ stands before it: "1.5 L" may be litres. */
  letter: boolean
}

const HINDI_ZERO = 0x0966
/** The same length as before, so places in it are places in the text. */
export const plainDigits = (s: string): string => s.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - HINDI_ZERO))

// Two Hindi letters with a dot below are written as one sign or as two.
const spellings = (w: string): string[] => { const two = w.normalize('NFD'); return [...new Set([w, two, two.replace(/ज\u093C/g, '\u095B').replace(/ड\u093C/g, '\u095C')])] }
const WORD = Object.keys(SIZES).flatMap(spellings).sort((a, b) => b.length - a.length).join('|')
const ITEM = new RegExp(`(?<!\\d|\\d[.,])(\\d+(?:,\\d+)*(?:\\.\\d+)?)(?!\\d|[.,]\\d)(?:[ \\u00a0-]{0,2}(${WORD})(?![\\p{L}\\p{M}\\p{N}]|-\\p{L}))?`, 'giu')
const MONEY_BEFORE = /(?:₹|(?<!\p{L})(?:rs|inr|rupees?|रु|रुपये|रुपए))[.\s]*$/iu
const plainKey = (figure: string): string => { const n = figure.replace(/,/g, '').replace(/^0+(?=\d)/, ''); return n.includes('.') ? n.replace(/\.?0+$/, '') : n }
const keyOf = (n: number): string => String(Number(n.toPrecision(15)))

/** `text` with 0-9 only. */
export function amountsIn(text: string): Amount[] {
  if (!/\d/.test(text)) return []
  const out: Amount[] = []
  for (const m of text.matchAll(ITEM)) {
    const [figure, word] = [m[1]!, m[2]]
    const money = MONEY_BEFORE.test(text.slice(Math.max(0, m.index - 12), m.index))
    // A small l without ₹ is litres.
    const scaled = word !== undefined && !(word === 'l' && !money)
    const read = amountOf(scaled ? `${figure} ${word}` : figure)
    const size = scaled ? SIZES[word.normalize('NFKC').toLowerCase()] ?? 1 : 1
    const figureTo = m.index + figure.length
    const next: Amount = { from: m.index, to: scaled ? m.index + m[0].length : figureTo, figureTo, key: read === null ? null : scaled ? keyOf(read) : plainKey(figure), size, joined: false, doubt: false, letter: scaled && word.length === 1 && !money }
    const last = out.at(-1)
    if (last && join(last, next, text.slice(last.to, next.from), figure)) continue
    out.push(next)
  }
  return out
}

/** Does this one belong to the one before it? "2 crore 50 lakh" and "1 lakh 50,000" do. Where it may or may not, both are doubtful. */
function join(last: Amount, next: Amount, between: string, figure: string): boolean {
  const n = Number(next.key)
  const smaller = last.size > 1 && next.key !== null && last.key !== null && next.size < last.size && n < last.size
  if (smaller && /^[ \u00a0]+$/.test(between) && (next.size > 1 || (n >= 1000 && figure.includes(',')))) {
    Object.assign(last, { to: next.to, key: keyOf(Number(last.key) + n), size: next.size > 1 ? next.size : last.size, joined: true, letter: last.letter && next.letter })
    return true
  }
  if (smaller && ((next.size > 1 && /^\s*(?:and|aur|और|&)\s*$/iu.test(between)) || (n >= 1000 && /^[ \u00a0]+$/.test(between)))) { last.doubt = true; next.doubt = true }
  // "1.5 to 2 lakh": the first is most likely 1.5 lakh, and never 1.5.
  if (last.size === 1 && next.size > 1 && /^\s*(?:-|–|—|to|se|से)\s*(?:₹|rs\.?|inr|रु\.?)?\s*$/iu.test(between)) { last.key = null; next.doubt = true }
  return false
}

const short = (n: number): number | null => { const r = Number(n.toFixed(2)); return Math.abs(r - n) < 1e-9 * Math.max(1, n) ? r : null }
const decimals = (n: number): number => (String(n).split('.')[1] ?? '').length
const grouped = (key: string): string => { const n = Number(key); return key.length > 15 || !Number.isFinite(n) ? key : indian(n, decimals(n)) }

/** The new amount in the way the old one was written there: lakh stays lakh, commas stay commas. */
export function writtenLike(now: Amount, said: string, was: Amount, text: string): string {
  const had = text.slice(was.from, was.to)
  const typed = said.slice(now.from, now.to)
  if (now.key === null) return typed
  if (was.size > 1) {
    // 90 lakh that became 2 crore is not "200 lakh".
    const n = was.joined || now.size > was.size ? null : short(Number(now.key) / was.size)
    if (n !== null && n >= 1) return `${indian(n, decimals(n))}${text.slice(was.figureTo, was.to)}`
    return now.size > 1 ? typed : grouped(now.key)
  }
  if (now.size > 1) return had.includes(',') || had.length < 5 ? grouped(now.key) : now.key
  return had.includes(',') && /^\d{4,15}$/.test(typed) ? grouped(typed) : typed
}
