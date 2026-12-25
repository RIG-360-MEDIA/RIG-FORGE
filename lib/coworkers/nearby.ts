/**
 * A small model often writes a name or an id almost right. It then gets the nearest ones it really knows, with the exact
 * way to call them, instead of a bare "no such thing". Nothing is ever run on a guess: it has to write the call itself.
 */
const flat = (s: string): string => s.toLowerCase().replace(/^functions?[._:]/, '').replace(/[^\p{L}\p{M}\p{N}]+/gu, '')

function pairs(s: string): Map<string, number> {
  const out = new Map<string, number>()
  for (let i = 0; i < s.length - 1; i++) out.set(s.slice(i, i + 2), (out.get(s.slice(i, i + 2)) ?? 0) + 1)
  return out
}

/** How alike two names are, 0 to 1, by the pairs of letters they share. */
export function alike(a: string, b: string): number {
  const [x, y] = [flat(a), flat(b)]
  if (x === '' || y === '') return 0
  if (x === y) return 1
  if (x.length < 2 || y.length < 2) return 0
  const [p, q] = [pairs(x), pairs(y)]
  let same = 0
  for (const [k, n] of p) same += Math.min(n, q.get(k) ?? 0)
  return (2 * same) / (x.length + y.length - 2)
}

const NEAR = 0.5
/** Closer than this, two names count as equally likely. */
const TIE = 0.08

/** The nearest first. Equally near ones stand in the order they were given, so a second run says the same. */
export function nearest<T>(word: string, all: readonly T[], names: (t: T) => readonly string[], most = 3): Array<{ it: T; score: number }> {
  return all
    .map((it, i) => ({ it, i, score: Math.max(0, ...names(it).map((n) => alike(word, n))) }))
    .filter((x) => x.score >= NEAR)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, most)
    .map(({ it, score }) => ({ it, score }))
}

/**
 * Why a coworker has not got a tool that Forge has. `ask`: `who` has it and can be asked. `other`: `who` has it and cannot be
 * asked from here. `closed`: an admin closed it for this person. `off`: nobody has it.
 */
export interface Lack { why: 'ask' | 'other' | 'closed' | 'off'; who?: string }

const SURELY = 0.85
/** A tool Forge has and this coworker has not, when that is surely what was meant: nearer than any of its own. */
export function notYours(name: string, own: readonly string[], others: readonly string[]): string | null {
  const [other] = nearest(name.slice(0, 100), others, (n) => [n], 1)
  if (!other || other.score < SURELY) return null
  const [mine] = nearest(name.slice(0, 100), own, (n) => [n], 1)
  return mine && mine.score >= other.score ? null : other.it
}

/** What to say about a tool name that does not exist: the one it must have meant, two when both fit, or nothing. */
export function meantTool(name: string, tools: ReadonlyArray<{ name: string; takes: string }>): string | null {
  const [first, second] = nearest(name.slice(0, 100), tools, (t) => [t.name, t.name.split('__').at(-1)!], 2)
  if (!first) return null
  const say = (t: { name: string; takes: string }): string => `${t.name}, which takes ${t.takes}`
  return second && first.score - second.score < TIE ? `Did you mean ${say(first.it)}, or ${say(second.it)}?` : `Did you mean ${say(first.it)}?`
}
