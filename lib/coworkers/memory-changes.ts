/**
 * How the person had a draft changed (M10): two versions of one text, compared by code. Only these kinds are seen:
 * greeting, ending, length, language, how sums are written, figures first, and a word that was swapped. Names, sums and
 * whole sentences are never taken from a draft.
 */
import { subjectOf } from './memory-pick'
import { meaningOf } from './memory-words'

export type HabitKind = 'greeting' | 'ending' | 'length' | 'language' | 'sums' | 'order' | 'word'
export interface Change { kind: HabitKind; before: string; after: string }

const longestFirst = (list: string): string[] => list.split('|').map((s) => s.trim()).sort((a, b) => b.length - a.length)
const GREETINGS = longestFirst('Respected Sir/Madam|Respected Sir|Respected Madam|Dear Sir/Madam|Dear Sir|Dear Madam|Dear all|Dear|Hello|Hi|Namaste|Namaskar|Good morning|Good afternoon|Good evening|नमस्ते|नमस्कार|आदरणीय|प्रिय|महोदय|महोदया')
const ENDINGS = longestFirst('Thanks and regards|Thanks & regards|With best regards|Best regards|Kind regards|Warm regards|With regards|Regards|Yours faithfully|Yours sincerely|Yours truly|Sincerely|Many thanks|Thank you|Thanks|Best wishes|Dhanyavaad|Dhanyavad|Saadar|सादर|धन्यवाद|भवदीय|भवदीया|शुभकामनाएँ|शुभकामनाएं')
const linesOf = (text: string): string[] => text.split('\n').map((l) => l.trim()).filter((l) => l !== '')
const starts = (line: string, of: readonly string[]): string => of.find((g) => line.toLowerCase().startsWith(g.toLowerCase()) && !/^[\p{L}\p{M}]/u.test(line.slice(g.length))) ?? ''
const greetingOf = (lines: readonly string[]): string => starts(lines[0] ?? '', GREETINGS)
const isEnding = (line: string): string => (line.length <= 40 ? starts(line, ENDINGS) : '')
const endingOf = (lines: readonly string[]): string => lines.slice(-4).map(isEnding).find((e) => e !== '') ?? ''

/** Only what stands between the greeting and the ending. */
function bodyOf(lines: readonly string[]): string[] {
  const from = greetingOf(lines) && (lines[0]?.length ?? 0) <= 60 ? 1 : 0
  const end = lines.findIndex((l, i) => i >= Math.max(from, lines.length - 4) && isEnding(l) !== '')
  return lines.slice(from, end < 0 ? undefined : end)
}

const HINDI_WORDS = new Set('hai hain ka ki ke ko se mein aur nahi kar karna karein liye par yeh woh aap aapka hum humein tha thi raha rahi gaya kripya'.split(' '))
export function languageOf(text: string): string {
  const letters = text.match(/\p{L}/gu)?.length ?? 0
  if ((text.match(/[\u0900-\u097F]/g)?.length ?? 0) > letters / 2) return 'Hindi'
  const words = text.toLowerCase().match(/[a-z]+/g) ?? []
  return words.length > 0 && words.filter((w) => HINDI_WORDS.has(w)).length / words.length >= 0.15 ? 'Hindi in English letters' : 'English'
}

/** The samples are fixed: a sum from a draft is never kept. */
export const SUM_FORMS = { indian: 'like 12,50,000', plain: 'like 1250000', western: 'like 1,250,000', words: 'like 12.5 lakh' } as const
const [LAKH, CRORE] = [100_000, 10_000_000]
function sumsIn(text: string): Map<keyof typeof SUM_FORMS, Set<number>> {
  const out = new Map<keyof typeof SUM_FORMS, Set<number>>()
  const add = (form: keyof typeof SUM_FORMS, n: number): void => { out.set(form, (out.get(form) ?? new Set()).add(Math.round(n))) }
  for (const m of text.matchAll(/(\d+(?:\.\d+)?)\s*(lakhs?|lacs?|crores?|लाख|करोड़)/giu)) add('words', Number(m[1]) * (/^(?:cr|क)/i.test(m[2]!) ? CRORE : LAKH))
  const rest = text.replace(/\d+(?:\.\d+)?\s*(?:lakhs?|lacs?|crores?|लाख|करोड़)/giu, ' ')
  for (const [m] of rest.matchAll(/(?<![\d,.])\d[\d,]*\d(?![\d,]*\d)/g)) {
    const form = /^\d{1,2}(?:,\d{2})+,\d{3}$/.test(m) ? 'indian' : /^\d{1,3}(?:,\d{3}){2,}$/.test(m) ? 'western' : /^\d{6,9}$/.test(m) ? 'plain' : null
    if (form) add(form, Number(m.replaceAll(',', '')))
  }
  return out
}
function sumsChange(before: string, after: string): Change | null {
  const [a, b] = [sumsIn(before), sumsIn(after)]
  for (const [from, had] of a) for (const [to, has] of b) {
    // The same amount in another dress, and none left in the old one.
    if (from !== to && !b.has(from) && [...had].some((n) => has.has(n))) return { kind: 'sums', before: SUM_FORMS[from], after: SUM_FORMS[to] }
  }
  return null
}

const FIGURE = /\d[\d,]{2,}|\d+(?:\.\d+)?\s*(?:%|lakh|crore|लाख|करोड़)|\d{1,2}[./-]\d{1,2}[./-]\d{2,4}/giu
function figuresFirst(before: readonly string[], after: readonly string[]): Change | null {
  if (before.length < 2 || after.length < 2 || before[0]!.match(FIGURE)) return null
  const [first, later]: string[][] = [after[0]!.match(FIGURE) ?? [], before.slice(1).join('\n').match(FIGURE) ?? []]
  return first!.some((f) => later!.includes(f)) ? { kind: 'order', before: '', after: 'figures first' } : null
}

/** Values, not style: a changed number, day or direction says nothing about how the person writes. */
const NOT_STYLE = /^(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|fifty|hundred|thousand|lakhs?|crores?|first|second|third|fourth|half|double|north|south|east|west|left|right|before|after|upper|lower|today|tomorrow|yesterday|yes|no|not)$/
const MOST_WORDS = 1200
interface Word { w: string; opens: boolean }
const wordsIn = (text: string): Word[] => [...text.matchAll(/[\p{L}\p{M}][\p{L}\p{M}'’-]*|\d[\d.,]*/gu)].slice(0, MOST_WORDS).map((m) => ({ w: m[0], opens: m.index === 0 || /[.!?।:\n]\s*$/u.test(text.slice(Math.max(0, m.index - 3), m.index)) }))
const stem = (w: string): string => w.replace(/(?:ies|ing|es|ed|s|d|e|y)$/, '')
/** "supply" and "supplies", "quick" and "quickly": a mistake put right, not another word. */
const oneWord = (a: string, b: string): boolean => stem(a) === stem(b) || a.startsWith(b) || b.startsWith(a)

/** A word that can be a habit, in small letters, or null: anything that may be a name or a value is left out. */
function habitWord(x: Word): string | null {
  const low = x.w.toLowerCase()
  if (NOT_STYLE.test(low)) return null
  // Hindi has no capitals to tell a name by, so only words of the trade.
  if (/[\u0900-\u097F]/.test(x.w)) return meaningOf(x.w) !== null ? x.w : null
  if (!/^[a-z]+$/.test(low)) return null
  return x.w === low || (x.opens && subjectOf(low).length === 0) ? low : null
}

/** One word for one word, in a text that is otherwise mostly the same. */
export function swapped(before: string, after: string): Change[] {
  const [a, b] = [wordsIn(before), wordsIn(after)]
  const same = (i: number, j: number): boolean => a[i]!.w.toLowerCase() === b[j]!.w.toLowerCase()
  const len = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) len[i]![j] = same(i, j) ? len[i + 1]![j + 1]! + 1 : Math.max(len[i + 1]![j]!, len[i]![j + 1]!)
  if (len[0]![0]! < Math.max(a.length, b.length) / 2) return []
  const left = new Set(b.map((x) => x.w.toLowerCase()))
  const out: Change[] = []
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (same(i, j)) { i++; j++; continue }
    const [fromI, fromJ] = [i, j]
    while (i < a.length && j < b.length && !same(i, j)) { if (len[i + 1]![j]! >= len[i]![j + 1]!) i++; else j++ }
    if (i >= a.length || j >= b.length) { i = a.length; j = b.length }
    if (i - fromI !== 1 || j - fromJ !== 1) continue
    const [x, y] = [habitWord(a[fromI]!), habitWord(b[fromJ]!)]
    if (x && y && !left.has(x) && Math.max(x.length, y.length) >= 5 && !oneWord(x, y) && !out.some((c) => c.before === x)) out.push({ kind: 'word', before: x, after: y })
  }
  return out.slice(0, 5)
}

const [SHORTER, LONGER, ENOUGH] = [0.6, 1.6, 40]
export function changesBetween(before: string, after: string): Change[] {
  const [a, b] = [linesOf(before), linesOf(after)]
  const [spoke, speaks] = [languageOf(before), languageOf(after)]
  // In another language everything else is different too.
  if (spoke !== speaks) return [{ kind: 'language', before: spoke, after: speaks }]
  const out: Change[] = []
  const [g, h, e, f] = [greetingOf(a), greetingOf(b), endingOf(a), endingOf(b)]
  if (g !== h) out.push({ kind: 'greeting', before: g, after: h })
  if (e !== f) out.push({ kind: 'ending', before: e, after: f })
  const [x, y] = [bodyOf(a), bodyOf(b)]
  const [n, m] = [wordsIn(x.join('\n')).length, wordsIn(y.join('\n')).length]
  if (n >= ENOUGH && m <= n * SHORTER) out.push({ kind: 'length', before: 'long', after: 'short' })
  if (m >= ENOUGH && m >= n * LONGER) out.push({ kind: 'length', before: 'short', after: 'long' })
  const sums = sumsChange(before, after)
  if (sums) out.push(sums)
  const order = figuresFirst(x, y)
  if (order) out.push(order)
  return [...out, ...swapped(x.join('\n'), y.join('\n'))]
}
