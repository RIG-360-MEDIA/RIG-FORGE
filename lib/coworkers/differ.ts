/** When two sources or two coworkers give different values for one thing: a small table made by the program. Never an average, never a quiet choice. */
import { NOTHING_FOUND } from './asked-values'
import { ours } from './planted'
import { heldBy, plainWords, sameValue, valuesIn } from './values'
import { dayInWords } from './when'
import { asData, isRecord } from './words'

export interface Told { name: string; value: string; by: string; date?: Date | null }
export interface Difference { name: string; say: Array<{ value: string; by: string; date: string | null }> }

const plainName = (s: string): string => (s.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).filter((w) => !['the', 'a', 'an', 'of', 'for'].includes(w)).join(' ')

/** `same` decides when two values are one. Whole sentences need a gentler rule than bare values. */
export function differences(told: readonly Told[], same: (a: string, b: string) => boolean = sameValue): Difference[] {
  const byName = new Map<string, Told[]>()
  for (const t of told) {
    const name = plainName(t.name)
    if (name !== '' && t.value.trim() !== '') byName.set(name, [...(byName.get(name) ?? []), t])
  }
  return [...byName.values()].flatMap((all) => {
    // Everyone who says the same stands on one line.
    const groups: Told[][] = []
    for (const t of all) { const g = groups.find((x) => x.every((y) => same(y.value, t.value))); if (g) g.push(t); else groups.push([t]) }
    if (groups.length < 2) return []
    return [{ name: all[0]!.name, say: groups.map((g) => ({ value: g[0]!.value.replace(/\s+/g, ' ').slice(0, 200), by: [...new Set(g.map((x) => x.by))].join(', '), date: newest(g) })) }]
  })
}

function newest(g: readonly Told[]): string | null {
  const at = Math.max(...g.map((x) => x.date?.getTime() ?? 0))
  return at > 0 ? dayInWords(new Date(at)) : null
}

/** A whole paragraph is no value to compare, and "not found" is no answer that differs. */
const isValue = (v: string): boolean => v.length <= 120 && !NOTHING_FOUND.test(v.trim())
/** The values a helper gave back one by one, with who it was and what it was asked. */
export const toldBy = (values: unknown, by: string): Told[] => (isRecord(values) ? Object.entries(values).flatMap(([name, value]) => (typeof value === 'string' && isValue(value) ? [{ name, value, by }] : [])) : [])

const line = (d: Difference): string => `${d.name}: ${d.say.map((s) => `${s.value} (${s.by})`).join(' | ')}`
/** For the coworker that leads. Two helpers may have looked at two different things: then this is simply the comparison. */
export const differNote = (told: readonly Told[]): string | null => {
  const all = differences(told)
  return all.length === 0 ? null : `Your coworkers gave different values under the same name:\n${asData(all.map(line).join('\n'))}\nIf they looked at different things, keep them apart. If it is the same thing: do not average and do not choose in silence. Take the official or the newer source and say why, or ask the person. Name the different values in your answer.`
}
/** Differences of which the answer names at most one side. */
export const unsaid = (told: readonly Told[], answer: string): string[] => differences(told).filter((d) => d.say.filter((s) => names(answer, s.value)).length < 2).map(line)
/** Written under the answer when it still keeps silent about them. */
export const differLine = (rows: readonly string[]): string | null => (rows.length > 0 ? `Different values came back:\n${rows.slice(0, 10).map((r) => `- ${r}`).join('\n')}` : null)
function names(answer: string, value: string): boolean {
  const v = valuesIn(value)
  if (v.dates.length + v.times.length + v.numbers.length > 0) return heldBy(value, answer)
  return ` ${plainWords(answer).replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')} `.includes(` ${plainWords(value).replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()} `)
}

export const WHAT_TO_DO = ours('These differ. Do not average and do not choose in silence. Take the official or the newer source and say why, or ask the person. Say in your answer that they differ.')
