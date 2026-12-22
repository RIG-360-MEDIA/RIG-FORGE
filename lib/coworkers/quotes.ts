/** Proves that a quote stands on its page, and that every figure in a claim stands in its quote (T27). Code decides, not a model. */
const DIGITS: Record<string, string> = Object.fromEntries([...'०१२३४५६७८९'].map((c, i) => [c, String(i)]))

/** The same words are the same words, whatever the line breaks, quote marks, dashes, link numbers or table lines. */
export const plainWords = (s: string): string =>
  s.normalize('NFKC').replace(/[०-९]/g, (c) => DIGITS[c]!).replace(/(\p{L})-\n(\p{Ll})/gu, '$1$2').replace(/ ?\[(?:page )?\d+\]/g, ' ').toLowerCase()
    .replace(/[\u2018\u2019\u201b\u2032`]/g, "'").replace(/[\u201c\u201d\u2033]/g, '"').replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[|#*•]/g, ' ').replace(/[\u200b-\u200d\ufeff\u00ad]/g, '').replace(/\s+/g, ' ').replace(/ ([,.;:!?)])/g, '$1').trim()

const NUMBER = /\d[\d,]*(?:\.\d+)?/g
const numbersIn = (s: string): string[] => (plainWords(s).match(NUMBER) ?? []).map((n) => n.replace(/,/g, '').replace(/^0+(?=\d)/, '').replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, ''))

export type QuoteTrouble = 'quote-too-short' | 'quote-not-on-the-page' | 'number-not-in-the-quote'
export function quoteTrouble(claim: string, quote: string, page: string): QuoteTrouble | null {
  const q = plainWords(quote)
  if (q.length < 12 || q.split(' ').length < 3) return 'quote-too-short'
  // Whole words only: "12 m" is not found inside "112 m".
  const text = plainWords(page)
  const edge = (c: string | undefined): boolean => c === undefined || !/[\p{L}\p{N}]/u.test(c)
  let at = text.indexOf(q)
  while (at >= 0 && !(edge(text[at - 1]) && edge(text[at + q.length]))) at = text.indexOf(q, at + 1)
  if (at < 0) return 'quote-not-on-the-page'
  const held = new Set(numbersIn(quote))
  return numbersIn(claim).every((n) => held.has(n)) ? null : 'number-not-in-the-quote'
}
