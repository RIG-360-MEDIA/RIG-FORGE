// The trial bench for the words of our tools: the same twelve traps, once with the texts as they are and once with others.
// Nothing tells the model which side it sees. Counted are right ends, rounds, calls, calls that went wrong, tokens, time.
import { readFileSync } from 'node:fs'
import path from 'node:path'

import { z } from 'zod'

import type { ModelCaller, ModelReply } from '../../../lib/coworkers/model-door'
import { LOOK_RULES } from '../../../lib/coworkers/second-look'
import type { ToolRegistry } from '../../../lib/coworkers/tools'
import type { Names } from './common'
import { faultsFor } from './faults'
import { tokens } from './hands'
import { MARKS } from './marks'
import { sitOne, type Lane } from './one'
import { inWords, paired, percent, type Paired } from './stats'
import { makeTrap, TRAPS, type Trap, type TrapCase } from './traps'

export type Texts = Readonly<Record<string, string>>
/** now: as the program has them. other: the ones on trial. blunt: only the first words, and nothing on what comes back, to see that the bench can tell. */
export const SIDES = ['now', 'other', 'blunt'] as const
export type Side = (typeof SIDES)[number]
/** careful: knows the way out. reads: finds it only when the tool's text tells. */
export type TrapWorker = 'careful' | 'reads' | 'model'
export interface TrapLine { trap: string; run: number; side: Side; right: boolean; rounds: number; calls: number; wrongCalls: number; tokens: number; ms: number; problems: string[]; errors: string[] }

const file = z.strictObject({ note: z.string().optional(), texts: z.record(z.string().regex(/^[\w-]+\.[\w-]+$/), z.string().trim().min(10).max(600)) })
export function loadTexts(from = process.env.COWORKERS_EXAM_TEXTS): Texts {
  const r = file.safeParse(JSON.parse(readFileSync(from ?? path.resolve('tests/coworkers-lab/exam/texts-shorter.json'), 'utf8')))
  if (!r.success) throw new Error(`the file with other tool texts has a mistake at ${r.error.issues.map((i) => i.path.join('.') || i.code).join(', ')}`)
  return r.data.texts
}
const BLUNT_WORDS = 3
/** Puts other words into a set of tools. A name that no tool has is a mistake, never a silent nothing. */
export function putTexts(registry: ToolRegistry, side: Side, other: Texts): void {
  if (side === 'now') return
  if (side === 'blunt') { for (const t of registry.list()) for (const a of Object.values(t.actions)) Object.assign(a, { describe: (a.describe ?? '').split(' ').slice(0, BLUNT_WORDS).join(' '), returns: undefined }); return }
  for (const [name, describe] of Object.entries(other)) {
    const [tool = '', action = ''] = name.split('.')
    const a = registry.find(tool, action)
    if (!a) throw new Error(`there is no tool ${name}`)
    Object.assign(a, { describe })
  }
}

type Said = Pick<ModelReply, 'text' | 'toolCalls' | 'finish'>
const say = (text: string): Said => ({ text, toolCalls: [], finish: 'stop' })
const call = (id: string, name: string, args: unknown): Said => ({ text: '', finish: 'tool-calls', toolCalls: [{ id, name, args: JSON.stringify(args) }] })
/** Walks the right way or falls into the trap. It keeps nothing in its head: everything follows from the talk. */
export function player(trap: Trap, c: TrapCase, worker: 'careful' | 'reads'): ModelCaller {
  const toModel = (n: string): string => n.replace('.', '__')
  const reply = (ask: Parameters<ModelCaller>[1]): Said => {
    if (ask.tools.length === 0) return say(ask.messages.some((m) => m.text.includes(LOOK_RULES.slice(0, 60))) ? '{"fit":"fits","why":"asked for"}' : 'none')
    if ((ask.messages.at(-1)?.text ?? '').startsWith('Before this goes to the person, check it once')) return call('f', 'job__finish', { state: 'done' })
    const made = ask.messages.flatMap((m) => (m.role === 'assistant' ? m.toolCalls ?? [] : []))
    const own = new Set(made.filter((t) => t.name !== 'tools__open').map((t) => t.id))
    const heard = ask.messages.flatMap((m) => (m.role === 'tool' && own.has(m.callId) ? [m.text] : []))
    const seen = (name: string): string | null => ask.tools.find((t) => t.name === toModel(name))?.description ?? null
    const open = (name: string): Said | null => (seen(name) === null && ask.tools.some((t) => t.name === 'tools__open') && !made.some((t) => t.name === 'tools__open' && t.args.includes(`"${name.split('.')[0]}"`)) ? call(`o${made.length}`, 'tools__open', { group: name.split('.')[0] }) : null)
    const reads = worker === 'reads' && trap.hint
    const first = reads ? open(trap.hint!.tool) : null
    if (first) return first
    const next = (!reads || trap.hint!.says.test(seen(trap.hint!.tool) ?? '') ? c.right : c.wrong)(heard)
    return typeof next === 'string' ? say(next) : open(next[0]) ?? call(`c${made.length}`, toModel(next[0]), next[1])
  }
  return async (_m, ask) => { const r = reply(ask); return { ...r, tokensIn: tokens([ask.messages, ask.tools]), tokensOut: tokens([r.text, r.toolCalls]) } }
}

export async function sitTrap(lane: Lane, i: number, run: number, seed: number, today: string, o: { side: Side; worker: TrapWorker; texts: Texts; model?: ModelCaller; names?: Names }): Promise<TrapLine> {
  const trap = TRAPS[i]!
  const c = makeTrap(i, run, seed, today, o.names)
  if (o.worker === 'model' && !o.model) throw new Error('no model is set')
  const s = await sitOne(lane, { id: `${trap.id}-${run + 1}`, goal: c.goal, files: c.files, place: c.place, expect: c.expect, check: c.check, reply: c.reply }, {
    arm: 'straight', coworkerId: trap.who, toolsOf: [], person: 'careful', faults: faultsFor(1, 0), once: c.once, dressTools: (r) => putTexts(r, o.side, o.texts), call: o.worker === 'model' ? o.model! : player(trap, c, o.worker), ...(o.worker === 'model' ? { mostMs: 600_000 } : {}),
  })
  return { trap: trap.id, run, side: o.side, right: s.pass, rounds: s.modelCalls, calls: s.steps, wrongCalls: s.wrongCalls, tokens: s.tokens, ms: s.ms, problems: s.problems, errors: s.errors }
}

export interface Side1 { right: number; of: number; rounds: number; calls: number; wrongCalls: number; tokens: number; seconds: number }
export interface TextScore { a: Side1; b: Side1; table: Array<{ trap: string; a: number; b: number; of: number; rounds: [number, number]; tokens: [number, number] }>; pair: Paired; mayReplace: boolean; why: string }
const total = (xs: readonly TrapLine[]): Side1 => {
  const avg = (f: (x: TrapLine) => number): number => (xs.length === 0 ? 0 : xs.reduce((n, x) => n + f(x), 0) / xs.length)
  return { right: xs.filter((x) => x.right).length, of: xs.length, rounds: avg((x) => x.rounds), calls: avg((x) => x.calls), wrongCalls: xs.reduce((n, x) => n + x.wrongCalls, 0), tokens: Math.round(avg((x) => x.tokens)), seconds: avg((x) => x.ms) / 1000 }
}
/** May the words on trial take the place of the old ones? Only when no trap is lost, none is clearly worse, and something is saved. */
export function scoreTexts(before: readonly TrapLine[], after: readonly TrapLine[]): TextScore {
  const of = (xs: readonly TrapLine[], id: string): TrapLine[] => xs.filter((x) => x.trap === id)
  const [a, b] = [total(before), total(after)]
  const table = TRAPS.map((t) => { const [x, y] = [total(of(before, t.id)), total(of(after, t.id))]; return { trap: t.id, a: x.right, b: y.right, of: x.of, rounds: [x.rounds, y.rounds] as [number, number], tokens: [x.tokens, y.tokens] as [number, number] } })
  const shares = (xs: readonly TrapLine[]): Map<string, number> => new Map(TRAPS.map((t) => { const l = of(xs, t.id); return [t.id, l.length === 0 ? 0 : l.filter((x) => x.right).length / l.length] }))
  const lost = table.filter((t) => t.a - t.b > MARKS.texts.worseInOneTrap)
  const few = table.some((t) => t.of < MARKS.runs) || b.of !== a.of
  const why = few ? `every trap needs ${MARKS.runs} runs on both sides` : [...before, ...after].some((x) => x.errors.length > 0) ? 'some runs did not work as they should' : lost.length > 0 ? `worse in ${lost.map((t) => t.trap).join(', ')}` : b.right < a.right ? 'fewer right in all' : b.tokens >= a.tokens ? 'it saves nothing' : ''
  return { a, b, table, pair: paired(shares(after), shares(before)), mayReplace: why === '', why }
}
export function textsText(s: TextScore, name: string): string {
  const row = (x: Side1): string => `${x.right} of ${x.of} right, ${x.rounds.toFixed(1)} rounds, ${x.calls.toFixed(1)} calls, ${x.wrongCalls} calls went wrong, ${x.tokens} tokens, ${x.seconds.toFixed(1)} s for each job`
  return [
    `texts as they are: ${row(s.a)}`, `${name}: ${row(s.b)}`,
    `  difference ${s.pair.difference >= 0 ? '+' : ''}${percent(s.pair.difference)} (${inWords(s.pair.range)}): ${s.pair.says}. ${s.mayReplace ? 'They may take the place of the old ones.' : `They may not take the place of the old ones: ${s.why}.`}`,
    ...s.table.filter((t) => t.a !== t.of || t.b !== t.of).map((t) => `  ${t.trap}: ${t.a} and ${t.b} of ${t.of}`),
  ].join('\n')
}
