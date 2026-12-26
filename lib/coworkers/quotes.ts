/** Proves that a quote stands on its page, and that every figure in a claim stands in its quote (T27). Code decides, not a model. */
import { saysOpposite } from './denial'
import { heldBy, plainWords } from './values'

export { plainWords }

/** Without the numbers Forge put there itself: links and pages. */
const bare = (s: string): string => plainWords(s.replace(/\[p\d+\]/gi, ' '))

/** The last one is a strong hint and no proof: ask again once, then show the quote beside the fact. */
export type QuoteTrouble = 'quote-too-short' | 'quote-not-on-the-page' | 'number-not-in-the-quote' | 'says-the-opposite'
/** What a coworker is told beside such an answer. */
export const TURNED = 'the quote holds a "not", an "except" or an "only if" that the answer leaves out, or the other way round'
/** The marks round a quote are not on the page. */
const unmarked = (quote: string): string => plainWords(quote).replace(/^["'\s]+|["'\s.,;:]+$/g, '')
const LETTER = /[\p{L}\p{M}\p{N}]/u
/** Is this letter inside a run that is no word but a line that lost its spaces? A figure is never cut out of one. */
function inRun(text: string, at: number): boolean {
  if (/\d/.test(text[at]!)) return false
  let [from, to] = [at, at]
  while (LETTER.test(text[from - 1] ?? ' ')) from -= 1
  while (LETTER.test(text[to + 1] ?? ' ')) to += 1
  return to - from >= 28
}
/** Whole words and whole figures only: "12 m" is not found inside "112 m", nor "5 m" inside "1.5 m". */
function whole(text: string, from: number, to: number): boolean {
  const [first, last, before, after] = [text[from]!, text[to - 1]!, text[from - 1] ?? ' ', text[to] ?? ' ']
  if ((LETTER.test(first) && LETTER.test(before) && !inRun(text, from)) || (LETTER.test(last) && LETTER.test(after) && !inRun(text, to - 1))) return false
  return !(/\d/.test(first) && /\d[.,/]$/.test(text.slice(0, from).slice(-2))) && !(/\d/.test(last) && /^[.,/]\d/.test(text.slice(to, to + 2)))
}
function stands(q: string, text: string): boolean {
  let at = q === '' ? -1 : text.indexOf(q)
  while (at >= 0 && !whole(text, at, at + q.length)) at = text.indexOf(q, at + 1)
  return at >= 0
}
/** Spaces beside marks, and the line in a divided word: a page has them or not, and a reader sets them as they belong. */
const tidy = (s: string): string => s.replace(/ ?([^\p{L}\p{M}\p{N}\s]) ?/gu, '$1').replace(/(?<=\p{L})-(?=\p{L})/gu, '')
/** Some PDFs lose nearly all spaces: "FeeofRs.5000/-hasbeenpaid". Only there the spaces do not count, never for one word that falls apart. */
function inGlued(q: string, text: string): boolean {
  const spaces = q.split(' ').length - 1
  const bare = q.replace(/ /g, '')
  if (spaces < 3 || bare.length < 20 || !/\S{16}/.test(text)) return false
  const at: number[] = []
  let joined = ''
  for (let i = 0; i < text.length; i++) if (text[i] !== ' ') { joined += text[i]; at.push(i) }
  for (let i = joined.indexOf(bare); i >= 0; i = joined.indexOf(bare, i + 1)) {
    const [from, to] = [at[i]!, at[i + bare.length - 1]! + 1]
    if (whole(text, from, to) && (text.slice(from, to).split(' ').length - 1) * 2 < spaces) return true
  }
  return false
}
/** Does it stand there, word for word? */
export function quoteIn(quote: string, page: string): boolean {
  const [q, text] = [unmarked(quote), plainWords(page)]
  if (q === '' || stands(q, text)) return q !== ''
  const [q2, text2] = [tidy(q), tidy(text)]
  return stands(q2, text2) || inGlued(q2, text2)
}

const WORD = /[\p{L}\p{M}\p{N}]+/gu
/**
 * The words of the page for a quote that left some of them out: "the EAC or SEAC concerned" where the page has "the EAC or SEAC or DEAC concerned".
 * What comes back is always cut out of the page itself, never the reader's version. Null: the quote has a word that does not stand there in this order.
 */
export function asOnPage(quote: string, page: string): string | null {
  if (quoteIn(quote, page)) return quote
  const mine = unmarked(quote).toLowerCase().match(WORD) ?? []
  if (mine.length < 10) return null
  const text = page.normalize('NFKC')
  const all = [...text.matchAll(WORD)].map((m) => ({ w: m[0].toLowerCase(), from: m.index!, to: m.index! + m[0].length }))
  const spare = Math.ceil(mine.length / 4)
  for (let s = 0; s < all.length; s++) {
    if (all[s]!.w !== mine[0]) continue
    let [at, left] = [s + 1, spare]
    let n = 1
    while (n < mine.length && at < all.length && left >= 0) {
      if (all[at]!.w === mine[n]) n += 1
      else left -= 1
      at += 1
    }
    if (n === mine.length && left >= 0) return text.slice(all[s]!.from, all[at - 1]!.to).replace(/\s+/g, ' ')
  }
  return null
}

/** `words`: how many the quote must have at least. A reader that copies a cell of a table may give fewer. */
export function quoteTrouble(claim: string, quote: string, page: string, words = 3): QuoteTrouble | null {
  const q = unmarked(quote)
  // A run without spaces counts as many words: some PDFs have none.
  if (q.length < words * 4 || (q.split(' ').length < words && q.length < 24)) return 'quote-too-short'
  if (!quoteIn(quote, page)) return 'quote-not-on-the-page'
  if (!heldBy(bare(claim), bare(quote))) return 'number-not-in-the-quote'
  return saysOpposite(claim, quote) ? 'says-the-opposite' : null
}

const wordsOf = (s: string): string[] => plainWords(s).match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
/** The first run of `many` words that stands in one of the pages, and not in what is allowed. Null when there is none. */
export function copiedRun(text: string, pages: Iterable<string>, allowed: readonly string[], many = 8): string | null {
  const own = new Set(allowed.flatMap((a) => runs(wordsOf(a), many)))
  const mine = new Set(runs(wordsOf(text), many).filter((r) => !own.has(r)))
  if (mine.size === 0) return null
  const starts = new Set([...mine].map((r) => r.slice(0, r.indexOf(' '))))
  for (const page of pages) {
    const w = wordsOf(page)
    for (let i = 0; i + many <= w.length; i++) if (starts.has(w[i]!)) { const r = w.slice(i, i + many).join(' '); if (mine.has(r)) return r }
  }
  return null
}
/** The same run as it was written, with its capitals and signs: a coworker copies what it is told, also names in small letters. */
export function asWritten(text: string, run: string): string | null {
  const [words, many] = [[...text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)], run.split(' ').length]
  for (let i = 0; i + many <= words.length; i++) {
    const last = words[i + many - 1]!
    const piece = text.slice(words[i]!.index, last.index! + last[0].length)
    if (wordsOf(piece).join(' ') === run) return piece
  }
  return null
}
const runs = (w: readonly string[], many: number): string[] => Array.from({ length: Math.max(0, w.length - many + 1) }, (_, i) => w.slice(i, i + many).join(' '))
