/**
 * Which project or person a question names. Matched against the names the
 * readers may see, so a hidden name is the same as one that does not exist.
 */
const GENERIC = new Set(['project', 'projects', 'the', 'a', 'an', 'of', 'and', 'for', 'at', 'in', 'on', 'new', 'phase', 'mr', 'mrs', 'ms', 'dr', 'ar', 'er'])

export const plain = (text: string): string => ` ${text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()} `

export interface Named { id: string; name: string }

export interface Match<T extends Named> {
  one: T | null
  /** Several fit equally well. */
  several: T[]
  /** The words of the question that made up the name. */
  used: string[]
}

/** The whole name counts most, then the most words of it. `part`: one word of a name is enough (a first name). */
export function findNamed<T extends Named>(question: string, all: readonly T[], part = false): Match<T> {
  const asked = plain(question)
  const scored = all.map((named) => {
    const words = plain(named.name).trim().split(' ')
    const own = words.filter((w) => !GENERIC.has(w))
    const found = own.filter((w) => asked.includes(` ${w} `))
    const whole = asked.includes(plain(named.name))
    const enough = whole || (own.length > 0 && (part ? found.length > 0 : found.length === own.length))
    return { named, used: whole ? words : found, score: enough ? (whole ? 100 : 0) + found.length : 0 }
  }).filter((s) => s.score > 0)
  const best = Math.max(0, ...scored.map((s) => s.score))
  const top = scored.filter((s) => s.score === best)
  return { one: top.length === 1 ? top[0]!.named : null, several: top.length > 1 ? top.map((s) => s.named) : [], used: [...new Set(top.flatMap((s) => s.used))] }
}
