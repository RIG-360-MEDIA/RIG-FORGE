/**
 * Long questions condensed before embedding (gap C6).
 *
 * The embedders read at most 512 tokens and cut the rest without a word, so
 * a long message (a pasted e-mail, a site note with the question at the end)
 * lost the part that mattered. Here a message over LONG_QUERY_TOKENS
 * (estimated) is condensed, extractively and deterministically: a header
 * with what the question asks (topic, use, plot area, place), then the
 * sentences that carry numbers, places, bylaw terms or the question itself,
 * in their original order, within the budget. No model call. The original
 * message is still what the answer is written for.
 */
import { placesIn } from './place'
import { analyzeQuery, describeConstraints, isConstrained } from './query-match'

/** Above this (estimated) the message is condensed. */
export const LONG_QUERY_TOKENS = 350
/** What a condensed query is cut to (estimated tokens). */
export const CONDENSED_BUDGET = 300

/**
 * Rough token count for the multilingual embedders: Latin words cost about
 * one token per 4 characters, Devanagari and other scripts about one per 2.
 */
export function estimateTokens(text: string): number {
  let n = 0
  for (const w of text.split(/\s+/)) {
    if (!w) continue
    const nonLatin = (w.match(/[^\u0000-ɏ]/gu) ?? []).length
    const latin = w.length - nonLatin
    n += Math.max(1, Math.ceil(latin / 4) + Math.ceil(nonLatin / 2))
  }
  return n
}

export interface CondensedQuery {
  /** The text to search with. */
  text: string
  condensed: boolean
  /** Estimated tokens of the original. */
  tokens: number
}

function sentencesOf(text: string): string[] {
  return text
    .split(/\n+|(?<=[.?!।])\s+/u)
    .map((s) => s.trim())
    .filter(Boolean)
}

function score(s: string, index: number, count: number): number {
  let v = 0
  if (/[\d०-९]/u.test(s)) v += 3
  if (placesIn(s).states.length) v += 3
  if (isConstrained(analyzeQuery(s))) v += 2
  if (/[?？]|\b(?:what|which|how|kya|kitna|kitni)\b|क्या|कितना|कितनी/iu.test(s)) v += 2
  if (index === count - 1) v += 1
  if (index === 0) v += 1
  return v
}

function cutToBudget(s: string, budget: number): string {
  const out: string[] = []
  let used = 0
  for (const w of s.split(/\s+/)) {
    const t = estimateTokens(w)
    if (used + t > budget) break
    out.push(w)
    used += t
  }
  return out.join(' ')
}

/** The message as is when short; condensed to CONDENSED_BUDGET when long. */
export function condenseQuery(text: string, budget = CONDENSED_BUDGET): CondensedQuery {
  const tokens = estimateTokens(text)
  if (tokens <= LONG_QUERY_TOKENS) return { text, condensed: false, tokens }
  const c = analyzeQuery(text)
  const places = placesIn(text).matches.map((m) => m.city ?? m.state)
  const header = [isConstrained(c) ? describeConstraints(c) : '', [...new Set(places)].join(', ')].filter(Boolean).join(', ')
  let left = budget - estimateTokens(header)
  const sentences = sentencesOf(text)
  const ranked = sentences
    .map((s, i) => ({ s, i, v: score(s, i, sentences.length) }))
    .sort((a, b) => b.v - a.v || b.i - a.i)
  const keep = new Map<number, string>()
  for (const r of ranked) {
    if (left <= 0) break
    const t = estimateTokens(r.s)
    if (t <= left) {
      keep.set(r.i, r.s)
      left -= t
    } else if (keep.size === 0) {
      // The best sentence alone is over the budget: keep its start.
      keep.set(r.i, cutToBudget(r.s, left))
      left = 0
    }
  }
  const body = [...keep.entries()].sort((a, b) => a[0] - b[0]).map(([, s]) => s).join(' ')
  return { text: header ? `${header}. ${body}` : body, condensed: true, tokens }
}
