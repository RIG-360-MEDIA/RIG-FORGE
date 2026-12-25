// The engine alone, with pretend doors that keep every answer, as the real ones do. A request that differs on a second
// run is an error here, so every test that runs twice also proves that a restart changes nothing.
import assert from 'node:assert/strict'

import { runEngine, type EngineInput, type EngineResult, type EngineTool, type Said } from '@/lib/coworkers/engine'
import type { Cover } from '@/lib/coworkers/coverage'
import type { GateAnswer } from '@/lib/coworkers/gate'
import type { ModelAsk, ModelReply } from '@/lib/coworkers/model-door'
import { tokensOf } from '@/lib/coworkers/fold'

export type Out = string | Array<[string, unknown]> | { text?: string; calls?: Array<[string, unknown]>; finish?: ModelReply['finish']; circles?: true } | 'away!'
export interface Ask { key: string; n: number; last: string; note: string; all: string; system: string; ask: ModelAsk }
export const T = (gateName: string, risk: EngineTool['risk'], sideBySide = false): EngineTool => ({ gateName, description: gateName, parameters: { type: 'object', properties: { id: { type: 'string' }, files: { type: 'array', items: { type: 'string' } }, step: { type: 'integer' } } }, risk, sideBySide })
export const TOOLS = [T('web.read', 'R', true), T('files.read', 'R', true), T('files.make', 'D'), T('tasks.move', 'C'), T('mail.send', 'S'), T('pc.remove', 'X'), T('plan.set', 'D'), T('plan.tick', 'D'), T('results.read', 'R', true), T('skills.read', 'R'), T('team.ask', 'D'), T('person.ask', 'R')]
export const T0 = Date.parse('2026-12-23T05:10:00Z') // 10:40 in India

/** The reminder after a result: looked at in its own tests. */
export const isNote = (t: string): boolean => t.startsWith('Keep in mind.') && !t.includes('Your plan now')

export class World {
  asks: Ask[] = []
  ran: string[] = []
  running = 0
  most = 0
  private models = new Map<string, { hash: string; reply: ModelReply }>()
  private acts = new Map<string, { hash: string; answer: GateAnswer }>()
  waiting = new Set<string>()
  messages: Array<{ text: string; at: Date; place: number | null } & Partial<Said>> = []
  limits: string[] = []
  shown: string[] = []
  heard = 0
  left = Infinity
  /** What a tool says it listed or opened. */
  covers: (name: string, args: Record<string, unknown>) => Cover | undefined = () => undefined
  /** What the person is asked about first. */
  asksFor: (name: string, args: Record<string, unknown>) => boolean = (name) => ['mail.send', 'pc.remove', 'person.ask'].includes(name)
  /** What the person read while the job was not over. */
  told: Array<{ place: number; text: string }> = []
  now = T0
  /** How many steps the job has after one more, as the gate counts them when a step begins. */
  stepsLeft?: () => number
  /** How long a step takes, so that the first of two may end last. */
  takes: (key: string) => number = () => 1
  constructor(private readonly model: (a: Ask) => Out | Promise<Out>, private readonly tool: (name: string, args: Record<string, unknown>, key: string) => unknown = () => ({ ok: true }), readonly input: Partial<EngineInput> = {}, private readonly count: (guess: number) => number = () => 1, private readonly tooLongAt = Infinity) {}

  private tick(): void { if (this.left-- <= 0) throw new Error('killed') }
  say(text: string, more: Partial<Said> = {}): void { this.messages.push({ text, at: new Date(this.now), place: null, ...more }) }

  run(): Promise<EngineResult> {
    return runEngine({ instructions: 'I am a test.', goal: 'Do the job.', tools: TOOLS, ...this.input }, {
      askModel: async (key, ask) => {
        this.tick()
        const hash = JSON.stringify(ask)
        const had = this.models.get(key)
        if (had) { assert.equal(hash, had.hash, `the request ${key} differs on a second run`); return { ok: true, reply: had.reply, modelId: 'm', nearLimit: false } }
        const texts = ask.messages.map((m) => m.text)
        const a: Ask = { key, n: Number(/\d+/.exec(key)![0]), last: texts.filter((x) => !isNote(x)).at(-1)!, note: texts.filter(isNote).at(-1) ?? '', all: texts.slice(1).join('\n'), system: texts[0]!, ask }
        const size = tokensOf(JSON.stringify(ask.messages))
        if (key.startsWith('t') && size > this.tooLongAt) return { ok: false, why: 'too-long', message: 'too long' }
        const out = await this.model(a)
        if (out === 'away!') return { ok: false, why: 'model-away' as never, message: 'away' }
        this.asks.push(a)
        const o = typeof out === 'string' ? { text: out } : Array.isArray(out) ? { calls: out } : out
        const reply: ModelReply = { text: o.text ?? '', toolCalls: (o.calls ?? []).map(([name, args], i) => ({ id: `x${i}`, name: name.replace('.', '__'), args: typeof args === 'string' ? args : JSON.stringify(args) })), ...('circles' in o && o.circles ? { circles: true as const } : {}), finish: o.finish ?? (o.calls ? 'tool-calls' : 'stop'), tokensIn: this.count(size), tokensOut: 1 }
        this.tick()
        this.models.set(key, { hash, reply })
        return { ok: true, reply, modelId: 'm', nearLimit: false }
      },
      act: async (key, tool, action, args, onlyAsk) => {
        this.tick()
        const name = `${tool}.${action}`
        const hash = JSON.stringify([name, args])
        const had = this.acts.get(key)
        if (had) { assert.equal(hash, had.hash, `the step ${key} differs on a second run`); return had.answer }
        if (this.waiting.has(key)) return { status: 'waiting', actionId: key, why: 'send' } as GateAnswer
        if (this.asksFor(name, args as Record<string, unknown>)) { this.waiting.add(key); this.pending.set(key, { name, args: args as Record<string, unknown>, hash }); return { status: 'waiting', actionId: key, why: 'send' } as GateAnswer }
        if (onlyAsk) return { status: 'refused', actionId: null, why: 'not-asked', message: '' }
        return this.carryOut(key, name, args as Record<string, unknown>, hash)
      },
      hear: async (place, answer) => {
        this.tick()
        if (place > this.heard) {
          const fresh = this.messages.filter((m) => m.place === null)
          if (fresh.length > 0 || answer === null) this.heard = place
          for (const m of fresh) m.place = place
          if (fresh.length > 0 && answer) this.shown.push(answer)
        }
        return this.messages.filter((m) => m.place === place).map((m) => ({ text: m.text, at: m.at, ...(m.from ? { from: m.from } : {}), ...(m.drops ? { drops: m.drops } : {}), ...(m.more ? { more: m.more } : {}), ...(m.news ? { news: m.news } : {}) }))
      },
      wentOn: async (place) => this.heard >= place,
      tell: async (place, text) => { this.tick(); if (!this.told.some((x) => x.place === place)) this.told.push({ place, text }) },
      keepLimits: async (l) => { this.tick(); this.limits = [...new Set([...this.limits, ...l])] },
    })
  }
  private pending = new Map<string, { name: string; args: Record<string, unknown>; hash: string }>()
  private async carryOut(key: string, name: string, args: Record<string, unknown>, hash: string): Promise<GateAnswer> {
    this.most = Math.max(this.most, ++this.running)
    await new Promise((r) => setTimeout(r, this.takes(key)))
    this.running -= 1
    let answer: GateAnswer
    const left = this.stepsLeft?.()
    const had = left === undefined ? {} : { left }
    try {
      const result = this.tool(name, args, key)
      this.ran.push(name)
      const cover = this.covers(name, args)
      answer = { status: 'done', actionId: key, result, ...had, ...(cover ? { cover } : {}), at: new Date(this.now).toISOString() } as GateAnswer
    } catch (e) {
      answer = { status: 'failed', actionId: key, why: (e as Error).message, ...had, at: new Date(this.now).toISOString() } as GateAnswer
    }
    this.acts.set(key, { hash, answer })
    return answer
  }
  async yes(keys = [...this.waiting]): Promise<void> {
    for (const k of keys) { const p = this.pending.get(k)!; this.waiting.delete(k); await this.carryOut(k, p.name, p.args, p.hash) }
  }
  no(key: string, words?: string, why = 'rejected'): void {
    const p = this.pending.get(key)!
    this.waiting.delete(key)
    this.acts.set(key, { hash: p.hash, answer: { status: 'refused', actionId: key, why, message: 'No.', ...(words ? { words } : {}), at: new Date(this.now).toISOString() } as GateAnswer })
  }
  /** To the end, saying yes to all. */
  async end(): Promise<EngineResult> {
    for (let i = 0; i < 50; i++) {
      const r = await this.run()
      if (r.state !== 'waiting') return r
      await this.yes()
    }
    throw new Error('never ended')
  }
}
export const FIN: [string, unknown] = ['job.finish', { state: 'done' }]
export const done = (r: EngineResult): string => { assert.equal(r.state, 'done', JSON.stringify(r)); return (r as { answer: string }).answer }
