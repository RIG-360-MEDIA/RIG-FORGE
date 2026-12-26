/**
 * Where a quote stands in a long paper: its page, and the clause or heading above it. The program looks it up in the text, so
 * nobody has to ask a model for the number of a clause. When it cannot be sure, it says nothing. Pure.
 */
const FIRST_WORDS = 10
/** A clause that stands further above than this is hardly the one the quote belongs to. */
const NEAR = 5000
const PAGE = /^\[page (\d{1,5})\]$/gm
const NAMED = /^(?:section|chapter|part|annex(?:ure)?|appendix|schedule|clause|article|regulation|rule|खंड|खण्ड|अध्याय|भाग|परिशिष्ट|अनुलग्नक|अनुसूची)\s*[-–:.]?\s*(?:[ivxlc]{1,6}|[a-z]|[\d०-९]{1,3}(?:\.\d{1,3})*)(?![\p{L}\p{M}\d])/iu
const MARKED = /^#{1,6}\s+\S/
/** "4.4.2.4.1 Doorways", "7.3 (2) Height": a number in steps, then a capital. "2.5 Crore" is an amount. */
const NUMBERED = /^\d{1,3}(?:\.\d{1,3}){1,6}\.?\s+(?:\([\da-z]{1,3}\)\s*)?(?!(?:Crores?|Lakhs?|Lacs?|Million|Billion|MM|CM|M|KM|KG|KN|KW|MPa|Sq|Percent|Per)\b)[\p{Lu}\p{Lo}]/u
const IN_CONTENTS = /\.{4,}|…\s*\d/

const isClause = (line: string): boolean => line.length >= 3 && !line.includes(' | ') && !IN_CONTENTS.test(line) && (MARKED.test(line) || NAMED.test(line) || NUMBERED.test(line))

/** Every place where these words stand, whatever lies between them: a line end, two spaces, a comma. */
function placesOf(text: string, quote: string): number[] {
  const words = quote.normalize('NFC').match(/[\p{L}\p{M}\p{N}]+/gu)?.slice(0, FIRST_WORDS) ?? []
  if (words.length < 3) return []
  return [...text.matchAll(new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${words.join('[^\\p{L}\\p{M}\\p{N}]{1,12}')}`, 'giu'))].slice(0, 20).map((m) => m.index)
}

/** How much of a page is shown before and after a quote to the one who judges it. */
const BEFORE = 1100
const AFTER = 700
/**
 * What stands round a quote on its page. A quote is often one line of a list or half a sentence: what the list is about, or
 * the "does not" before it, stands outside of it. Null when the quote is not found.
 */
export function roundOf(text: string, quote: string): string | null {
  const [at] = placesOf(text, quote)
  if (at === undefined) return null
  const end = Math.min(text.length, at + quote.length)
  const [from, to] = [Math.max(0, at - BEFORE), Math.min(text.length, end + AFTER)]
  return `${from > 0 ? '… ' : ''}${text.slice(from, to).trim()}${to < text.length ? ' …' : ''}`
}
const SENTENCE_BEGINS = /[.;:!?।|](?=\s)|\n\s*\n|\n(?=\s*(?:[-*•#]|\(?[\da-z]{1,4}[).]))/giu
/**
 * The quote with the beginning of its sentence: "The department does not | charge any fees". The quote itself when it begins one.
 * A question is read with the answer under it.
 */
export function sentenceOf(text: string, quote: string): string {
  const [at] = placesOf(text, quote)
  if (at === undefined) return quote
  const from = Math.max(0, at - 300)
  const starts = [...text.slice(from, at + 8).matchAll(SENTENCE_BEGINS)].map((m) => from + m.index + m[0].length).filter((n) => n <= at)
  const lead = text.slice(Math.max(from, ...starts), at).trim()
  const answer = /\?["'”’\s]*$/.test(quote) ? text.slice(at + quote.trimEnd().length).replace(/^[\s?"'”’[\]\d]+/, '').split(/\n\s*\n|\n#/)[0]!.slice(0, 400).trim() : ''
  return [lead, quote, answer].filter(Boolean).join(' ')
}

/** "Rule 27(7)", "s. 18(2)", "Form 4": a name of a place, and no figure that somebody measures. */
const NAMED_PLACE = /(?<![\p{L}\p{M}])(?:sub-?\s?)?(?:rules?|sections?|sec|s|clauses?|cl|para(?:graph)?s?|articles?|regulations?|reg|chapters?|schedules?|annex(?:ure)?|appendix|forms?|ans(?:wer)?|questions?|q|tables?|items?|entry|parts?)\.?\s?-?\s?(\d{1,4}(?:\.\d{1,3})*[a-z]?)((?:\s?\([\da-z]{1,4}\))*)/giu
const HEADING_ABOVE = 9000
/** "The 2022 Act", "Rules, 2024": the name of a law, and no date. */
const LAW = '(?:act|rules?|code|bye-?laws?|regulations?|order|notification|policy|scheme)'
const NAMED_LAW = new RegExp(`(?<!\\d)((?:19|20)\\d\\d)(?=\\s+${LAW}\\b)|(?<=\\b${LAW},?\\s+(?:of\\s+)?)((?:19|20)\\d\\d)(?!\\d)`, 'giu')
/** The claim without the names of places that really stand above its quote, or in it. A number that stands nowhere stays, and is then found missing. */
export function withoutPlaces(claim: string, text: string, quote: string): string {
  const [at] = placesOf(text, quote)
  if (at === undefined) return claim
  const near = text.slice(Math.max(0, at - HEADING_ABOVE), at + quote.length).normalize('NFKC').toLowerCase()
  const number = (n: string): boolean => new RegExp(`(?<![\\d.,/])${n.toLowerCase().replace(/\./g, '\\.')}(?![\\d/]|[.,]\\d)`, 'u').test(near)
  const law = (all: string): string => (new RegExp(`(?<!\\d)${all}(?!\\d)`).test(text) ? ' ' : all)
  return claim.replace(NAMED_LAW, law).replace(NAMED_PLACE, (all, n: string, subs: string) => (number(n) && [...subs.matchAll(/\(([\da-z]{1,4})\)/gi)].every((m) => near.includes(`(${m[1]!.toLowerCase()})`) || near.includes(`${m[1]!.toLowerCase()})`)) ? ' ' : all))
}

function above(text: string, at: number): { page: string | null; clause: string | null } {
  const pages = [...text.slice(0, at).matchAll(PAGE)]
  const from = Math.max(0, at - NEAR)
  // The line the quote itself stands in counts too: "4.2 The door shall …". A line that was cut in two at `from` does not.
  const lineEnd = text.indexOf('\n', at)
  const lines = text.slice(from, lineEnd < 0 ? text.length : lineEnd).split('\n').slice(from > 0 ? 1 : 0)
  const clause = lines.map((l) => l.trim()).filter(isClause).at(-1) ?? null
  return { page: pages.at(-1)?.[1] ?? null, clause: clause && clause.replace(/^#+\s*/, '').replace(/ ?\[\d+\]/g, '').replace(/\s+/g, ' ').slice(0, 80) }
}

/** "page 34, 4.4.2.4.1 Doorways". Words that stand in several places get only what all of these have in common. */
export function placeOf(text: string, quote: string): string | null {
  const found = placesOf(text, quote).map((at) => above(text, at))
  const [first] = found
  if (!first) return null
  const page = found.every((f) => f.page === first.page) ? first.page : null
  const clause = found.every((f) => f.clause === first.clause) ? first.clause : null
  return [...(page ? [`page ${page}`] : []), ...(clause ? [clause] : [])].join(', ') || null
}
