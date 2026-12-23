/** When two sources or two coworkers give different values for one thing: a small table made by the program. Never an average, never a quiet choice. */
import { sameValue } from './values'
import { dayInWords } from './when'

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

export const WHAT_TO_DO = 'These differ. Do not average and do not choose in silence. Take the official or the newer source and say why, or ask the person. Say in your answer that they differ.'
