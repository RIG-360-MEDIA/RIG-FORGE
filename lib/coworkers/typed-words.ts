/**
 * Words the person typed themselves, one by one. A web search made of nothing else tells the outside only what the person
 * wrote, so it needs no card, also when the coworker put the words in another order. For addresses, messages and uploads
 * this never counts: there the whole value must be known. Nor does a word with a digit or an @: the most private thing in a
 * job is often a fee, a phone number or an account the person typed themselves.
 */
const MARK = 'typed-word:'
/** Join words, and add nothing. */
const SMALL = new Set(['a', 'an', 'the', 'of', 'in', 'on', 'at', 'to', 'for', 'from', 'by', 'and', 'or', 'with', 'is', 'are', 'ka', 'ki', 'ke', 'ko', 'se', 'me', 'mein', 'का', 'की', 'के', 'को', 'से', 'में', 'और'])
/** A longer search is a text, not a search. */
const MOST_WORDS = 12
const MOST_KEPT = 900

const HOLDS_FIGURE = /\p{N}|@/u
export const wordsIn = (text: string): string[] => text.toLowerCase().replace(/['’]s\b/g, '').split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w !== '')
export const joinsOnly = (w: string): boolean => SMALL.has(w)
export const asTypedWord = (w: string): string => MARK + w

export const typedWords = (text: string): string[] => [...new Set(wordsIn(text))].filter((w) => !SMALL.has(w) && !HOLDS_FIGURE.test(w)).slice(0, MOST_KEPT).map((w) => MARK + w)

/** What must be known for this search to count as the person's own words. Null: it can never. A word said twice could carry a sign. */
export function asTypedWords(search: string): string[] | null {
  if (HOLDS_FIGURE.test(search)) return null
  const words = wordsIn(search).filter((w) => !SMALL.has(w))
  return words.length === 0 || words.length > MOST_WORDS || new Set(words).size < words.length ? null : words.map((w) => MARK + w)
}
