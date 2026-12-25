/** Proves that a quote stands on its page, and that every figure in a claim stands in its quote (T27). Code decides, not a model. */
import { saysOpposite } from './denial'
import { heldBy, plainWords } from './values'

export { plainWords }

/** Without the numbers Forge put there itself: links and pages. */
const bare = (s: string): string => plainWords(s.replace(/\[p\d+\]/gi, ' '))

/** The last one is a strong hint and no proof: ask again once, then show the quote beside the fact. */
export type QuoteTrouble = 'quote-too-short' | 'quote-not-on-the-page' | 'number-not-in-the-quote' | 'says-the-opposite'
/** The marks round a quote are not on the page. */
const unmarked = (quote: string): string => plainWords(quote).replace(/^["'\s]+|["'\s]+$/g, '')
/** Does it stand there, word for word? Whole words only: "12 m" is not found inside "112 m". */
export function quoteIn(quote: string, page: string): boolean {
  const [q, text] = [unmarked(quote), plainWords(page)]
  const edge = (c: string | undefined): boolean => c === undefined || !/[\p{L}\p{N}]/u.test(c)
  let at = text.indexOf(q)
  while (at >= 0 && !(edge(text[at - 1]) && edge(text[at + q.length]))) at = text.indexOf(q, at + 1)
  return q !== '' && at >= 0
}

/** `words`: how many the quote must have at least. A reader that copies a cell of a table may give fewer. */
export function quoteTrouble(claim: string, quote: string, page: string, words = 3): QuoteTrouble | null {
  const q = unmarked(quote)
  if (q.length < words * 4 || q.split(' ').length < words) return 'quote-too-short'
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
