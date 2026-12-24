// What fills the talk: rules, each tool, each result, the person's words, its own words. A model reads about 60,000
// tokens at once, so we have to know what eats them. Counted on the very text that goes out.
import { tokensOf } from '../../../lib/coworkers/fold'
import type { ModelAsk } from '../../../lib/coworkers/model-door'

export interface Parts {
  rules: number
  /** By tool, such as `mail`. */
  tools: Record<string, number>
  results: Record<string, number>
  /** What the person wrote, with the notes Forge puts beside it. */
  person: number
  /** What the coworker wrote itself, its calls included. */
  own: number
}
export interface Fill { /** How it stood when it was fullest. */ fullest: Parts; asks: number; /** All asks together, by our count and by the model service's own. */ ours: number; theirs: number }

const group = (name: string): string => name.split('__')[0]!
const add = (to: Record<string, number>, key: string, n: number): Record<string, number> => ({ ...to, [key]: (to[key] ?? 0) + n })
const sum = (x: Record<string, number>): number => Object.values(x).reduce((a, b) => a + b, 0)
export const totalOf = (p: Parts): number => p.rules + sum(p.tools) + sum(p.results) + p.person + p.own

export function partsOf(ask: ModelAsk): Parts {
  let p: Parts = { rules: 0, tools: {}, results: {}, person: 0, own: 0 }
  for (const t of ask.tools ?? []) p = { ...p, tools: add(p.tools, group(t.name), tokensOf(JSON.stringify(t))) }
  const called = new Map<string, string>()
  for (const m of ask.messages) {
    const n = tokensOf(m.text) + 6
    if (m.role === 'system') p = { ...p, rules: p.rules + n }
    else if (m.role === 'user') p = { ...p, person: p.person + n }
    else if (m.role === 'tool') p = { ...p, results: add(p.results, group(called.get(m.callId) ?? 'unknown'), n) }
    else {
      for (const c of m.toolCalls ?? []) called.set(c.id, c.name)
      p = { ...p, own: p.own + n + tokensOf(m.thought ?? '') + (m.toolCalls ?? []).reduce((s, c) => s + tokensOf(c.args) + tokensOf(c.name) + 8, 0) }
    }
  }
  return p
}

/** Listens to every ask of one job. */
export class Filling {
  private fullest: Parts = { rules: 0, tools: {}, results: {}, person: 0, own: 0 }
  private asks = 0
  private ours = 0
  private theirs = 0
  heard(ask: ModelAsk, tokensIn: number): void {
    const p = partsOf(ask)
    const n = totalOf(p)
    this.asks++
    this.ours += n
    this.theirs += tokensIn
    // Side questions, such as a look at a picture, have no tools and are not the talk.
    if ((ask.tools ?? []).length > 0 && n > totalOf(this.fullest)) this.fullest = p
  }
  get fill(): Fill { return { fullest: this.fullest, asks: this.asks, ours: this.ours, theirs: this.theirs } }
}

export interface FillReport { jobs: number; average: number; most: number; shares: { rules: number; tools: number; results: number; person: number; own: number }; /** Average tokens, the biggest first. */ byTool: Array<[string, number]>; byResult: Array<[string, number]>; /** Our count against the service's own, 0.03 = 3% apart. Null with a scripted worker, which counts nothing. */ apart: number | null }
export function fillReport(all: readonly Fill[], counted: boolean): FillReport {
  const full = all.map((f) => f.fullest).filter((p) => totalOf(p) > 0)
  const per = Math.max(1, full.length)
  const each = (of: (p: Parts) => Record<string, number>): Array<[string, number]> => {
    const merged = full.reduce<Record<string, number>>((m, p) => Object.entries(of(p)).reduce((x, [k, n]) => add(x, k, n), m), {})
    return Object.entries(merged).map(([k, n]): [string, number] => [k, Math.round(n / per)]).sort((a, b) => b[1] - a[1])
  }
  const whole = full.reduce((n, p) => n + totalOf(p), 0)
  const share = (of: (p: Parts) => number): number => (whole === 0 ? 0 : full.reduce((n, p) => n + of(p), 0) / whole)
  const [ours, theirs] = [all.reduce((n, f) => n + f.ours, 0), all.reduce((n, f) => n + f.theirs, 0)]
  return {
    jobs: full.length, average: Math.round(whole / per), most: Math.max(0, ...full.map(totalOf)),
    shares: { rules: share((p) => p.rules), tools: share((p) => sum(p.tools)), results: share((p) => sum(p.results)), person: share((p) => p.person), own: share((p) => p.own) },
    byTool: each((p) => p.tools), byResult: each((p) => p.results), apart: counted && theirs > 0 ? Math.abs(ours - theirs) / theirs : null,
  }
}
export function fillText(r: FillReport): string {
  const pc = (x: number): string => `${Math.round(x * 100)}%`
  const list = (x: Array<[string, number]>): string => x.slice(0, 6).map(([k, n]) => `${k} ${n}`).join(', ')
  return [
    `What fills the talk at its fullest: ${r.average} tokens on average, ${r.most} at most (${r.jobs} jobs)`,
    `  rules ${pc(r.shares.rules)}, tool texts ${pc(r.shares.tools)}, results ${pc(r.shares.results)}, the person's words ${pc(r.shares.person)}, its own words ${pc(r.shares.own)}`,
    `  biggest tool texts: ${list(r.byTool)}`, ...(r.byResult.length > 0 ? [`  biggest results: ${list(r.byResult)}`] : []),
    r.apart === null ? '  not compared with a model service: the worker was scripted' : `  our count and the service's own are ${pc(r.apart)} apart${r.apart > 0.05 ? ', MORE THAN 5%' : ''}`,
  ].join('\n')
}
