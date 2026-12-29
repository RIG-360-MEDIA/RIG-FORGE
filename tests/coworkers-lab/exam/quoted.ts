/**
 * Words an answer puts in quotes must stand on a page it read. One other thing may be quoted: words it searched for, when it
 * tells how it looked ("I searched for “fire rating 60 minutes”"). They count only when that search really ran.
 */
const flat = (x: string): string => x.replace(/<[^>]+>/g, ' ').replace(/[*_`]/g, '').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').toLowerCase()
const bare = (x: string): string => flat(x).replace(/["“”']/g, ' ').replace(/,?\s+(?:and|or)\s*$/, '').replace(/[\s,.;:…]+$/, '').replace(/\s+/g, ' ').replace(/\s+([,.;])/g, '$1').trim()
const MINUTES = /\b(?:30|45|60|90|120)[- ]?min/i

/** `pages`: their html. `searched`: the words of every search that ran. */
export function unfounded(answer: string, pages: readonly string[], searched: readonly string[]): string[] {
  const all = pages.map(flat).join('\n')
  const asked = searched.map(bare)
  const wasSearched = (x: string): boolean => { const b = bare(x); return b !== '' && asked.some((q) => q.includes(b)) }
  const quotes = [...answer.matchAll(/["“]([^"“”]{20,400})["”]/g)].map((m) => flat(m[1]!).replace(/[.…]+$/, '').trim())
  // A number of minutes is a rating. Only a sentence that lists how it searched may hold one: "searched ... including", and no word of a finding.
  const lists = (x: string): boolean => /\bsearched\b.*\b(?:for|including|include|with|using|words?|terms?)\b/i.test(x) && !/\b(?:found (?:a|an|the|that)|shows?|confirm\w*|resists?|have|has|had|is|are|was|were|provides?|gives?|offers?)\b/i.test(x.replace(/["“][^"“”]*["”]/g, ' '))
  const rated = answer.split(/(?<=[.!?])\s+|\n+/).some((s) => MINUTES.test(s) && !lists(s))
  return [...(rated ? ['gives a fire rating that stands on no page'] : []), ...quotes.filter((x) => !all.includes(x) && !wasSearched(x)).map((x) => `quotes words that stand on no page: ${x.slice(0, 100)}`)]
}
