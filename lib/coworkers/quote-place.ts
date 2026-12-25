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
