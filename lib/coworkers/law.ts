// A law that was replaced reads like any other, and an answer from it is wrong in a way nobody sees. So before an answer
// rests on a law, somebody has to have looked whether it is still in force.

const YEAR = String.raw`(?:18|19|20)\d\d`
const WORD = String.raw`(?:\p{Lu}[\p{L}\d'’&/.-]*|of|and|for|the|to|in|on|&|\([^()\n]{2,40}\))`
const LAW = new RegExp(String.raw`(?<![\p{L}\d])((?:${WORD}[ \u00a0]+){1,12}?(?:Act|Rules|Code|Regulations?|Bye-?[ ]?[Ll]aws|Byelaws|Ordinance))(?:[ ]?\([^()\n]{2,40}\))?,?[ ]+(${YEAR})(?!\d)`, 'gu')
/** Words that stand in the name of every law. */
const EVERY = new Set(['act', 'rules', 'code', 'regulation', 'regulations', 'byelaws', 'bye', 'laws', 'ordinance', 'the', 'and', 'for', 'of', 'to', 'in', 'on', 'under', 'section', 'rule', 'see', 'per', 'as'])
/** Looking for its amendments is not enough: a law that was replaced had amendments too. */
const LOOKED = /repeal|supersed|replac|in force|still valid|valid today|new (?:act|law|rules)|current(?:ly)? (?:law|act|rules)|निरस्त/iu
const MOST = 4

export interface Law { name: string; year: string }

const wordsOf = (s: string): string[] => (s.toLowerCase().match(/[\p{L}\d]{2,}/gu) ?? []).filter((w) => !EVERY.has(w))
const same = (a: Law, b: Law): boolean => a.year === b.year && (wordsOf(a.name).every((w) => wordsOf(b.name).includes(w)) || wordsOf(b.name).every((w) => wordsOf(a.name).includes(w)))

/** The laws a text names with their year, the ones named most first. */
export function lawsIn(text: string): Law[] {
  const found: Array<Law & { n: number }> = []
  for (const m of text.matchAll(LAW)) {
    // "Under the Haryana Fire Service Act, 2009": the name begins after the small words.
    const name = m[1]!.replace(/^(?:(?:Under|See|As|Per|Section|Rule|In|The|And|Of|For|To|On|the|and|of|for|to|in|on)[ \u00a0]+)+/u, '').trim()
    const law = { name, year: m[2]! }
    if (wordsOf(name).length === 0) continue
    const had = found.find((f) => same(f, law))
    if (had) had.n += 1
    else found.push({ ...law, n: 1 })
  }
  return found.sort((a, b) => b.n - a.n).map(({ name, year }) => ({ name, year }))
}

/** The laws of an answer for which no step looked whether they still hold. `looked`: what was searched for and asked, as text. */
export function lawsNotLooked(text: string, looked: readonly string[]): Law[] {
  const asked = looked.filter((l) => LOOKED.test(l)).map((l) => new Set(wordsOf(l)))
  const known = (law: Law): boolean => { const w = wordsOf(law.name); return asked.some((s) => w.filter((x) => s.has(x)).length >= Math.max(1, Math.ceil(w.length * 0.6))) }
  return lawsIn(text).filter((l) => !known(l)).slice(0, MOST)
}

export const lawName = (l: Law): string => `${l.name}, ${l.year}`
export const lawLine = (laws: readonly Law[]): string | null => (laws.length === 0 ? null : `Not checked whether still in force: ${laws.map(lawName).join('; ')}.`)
