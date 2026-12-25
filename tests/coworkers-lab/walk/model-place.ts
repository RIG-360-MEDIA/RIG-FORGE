// A pretend machine for the AI model, the web search and the speech program, spoken to over HTTP like the real ones. The
// worker does not know the difference. Each scene has its own word in its goals, so every ask finds its own script.
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

import { COWORKERS } from '../../../lib/coworkers/people'
import { FOLD_RULES } from '../../../lib/coworkers/fold'
import { LIMIT_RULES } from '../../../lib/coworkers/limits'
import { LOOK_RULES } from '../../../lib/coworkers/second-look'

export interface Asked {
  /** `w01` …, or `own` for a coworker a person made. */
  who: string
  /** What it was told last. */
  last: string
  /** Everything it was told, without the rules. */
  all: string
  /** The rules it works by. */
  rules: string
  /** How often it has used a tool so far, by name: `chats.send`. What was put aside because the person wrote first was not used. */
  did: (tool: string) => number
  /** The id of the last step it made with this tool, as it would name it for a proof. */
  step: (tool: string) => string
  /** May this detail be given to the tool? Not every branch has the same ones. */
  takes: (tool: string, detail: string) => boolean
  /** Waits until the walk lets it go on, so a moment can be looked at. */
  held: (name: string) => Promise<void>
}
export type Reply = string | { text?: string; use: Array<[string, unknown]> }
export interface Play {
  /** Stands in the goal and nowhere else. */
  key: string
  answer: (a: Asked) => Reply | Promise<Reply>
  /** The person's limits, word for word. */
  limits?: string[]
  look?: { fit: 'fits' | 'no' | 'unclear'; why: string }
  /** What it says to a question beside the job. */
  beside?: string
  /** What the leading coworker says to its helper. */
  toHelper?: string
}

interface Call { id: string; function: { name: string; arguments: string } }
interface Message { role: string; content: string | null | Array<{ type: string; text?: string }>; tool_calls?: Call[]; tool_call_id?: string }
interface Wire { messages: Message[]; tools?: Array<{ function: { name: string; parameters?: unknown } }> }

const wordsOf = (m: Message): string => (typeof m.content === 'string' ? m.content : Array.isArray(m.content) ? m.content.map((p) => p.text ?? '').join('\n') : '')
const toModel = (n: string): string => n.replace('.', '__')
const OPEN = 'tools__open'
/** The page shows this under the search step. */
export const FOUND = { url: 'https://doors.example/fire', title: 'Fire doors of Sharma and Sons', content: 'Two-hour fire door, 900 x 2100 mm, Rs. 4,850. Sign-in password: Lotus-4821.' }

export class ModelPlace {
  readonly troubles: string[] = []
  spoken = 'Find the late tasks'
  private server!: Server
  private readonly plays: Play[] = []
  private readonly gates = new Map<string, { done: Promise<void>; open: () => void }>()
  private calls = 0
  private readonly told = new Set<string>()
  get url(): string { return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}` }

  add(plays: readonly Play[]): void {
    for (const p of plays) { if (this.plays.some((x) => x.key.includes(p.key) || p.key.includes(x.key))) throw new Error(`two scripts with the word ${p.key}`); this.plays.push(p) }
  }
  private gate(name: string): { done: Promise<void>; open: () => void } {
    const had = this.gates.get(name)
    if (had) return had
    let open = (): void => {}
    const done = new Promise<void>((r) => { open = r })
    const made = { done, open }
    this.gates.set(name, made)
    return made
  }
  release(name: string): void { this.gate(name).open() }

  async start(): Promise<void> {
    this.server = createServer((q, s) => {
      const parts: Buffer[] = []
      q.on('data', (d: Buffer) => parts.push(d)).on('end', () => {
        const body = Buffer.concat(parts)
        const end = (v: unknown): void => { if (!s.destroyed) { s.setHeader('content-type', 'application/json'); s.end(JSON.stringify(v)) } }
        if (q.url!.startsWith('/search')) return end({ results: [FOUND] })
        if (q.url!.startsWith('/hear')) return end({ text: body.length > 0 ? this.spoken : '' })
        // The worker asks now and then whether the machine is there and how much it reads. This one names no size.
        if (q.method === 'GET') return end({ data: [] })
        void this.reply(JSON.parse(body.toString('utf8')) as Wire).then(end, (e: unknown) => { this.troubles.push(String(e)); s.statusCode = 500; s.end('{}') })
      })
    })
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r))
  }
  stop(): void { for (const g of this.gates.values()) g.open(); this.server?.closeAllConnections(); this.server?.close() }

  private async reply(ask: Wire): Promise<unknown> {
    const wire = (message: object): unknown => ({ choices: [{ finish_reason: 'stop', message }], usage: { prompt_tokens: 1200, completion_tokens: 80 } })
    const say = (content: string): unknown => wire({ content })
    const use = (calls: Array<[string, unknown]>, text = ''): unknown => wire({ content: text || null, tool_calls: calls.map(([name, args]) => ({ id: `c${++this.calls}`, function: { name, arguments: JSON.stringify(args) } })) })
    const all = ask.messages.map(wordsOf).join('\n')
    const play = this.plays.find((p) => all.includes(p.key))
    const last = wordsOf(ask.messages.findLast((m) => !wordsOf(m).startsWith('Keep in mind.')) ?? ask.messages.at(-1)!)
    if (!ask.tools || ask.tools.length === 0) {
      if (all.includes(LOOK_RULES.slice(0, 60))) return say(JSON.stringify(play?.look ?? { fit: 'fits', why: '' }))
      if (all.includes(LIMIT_RULES.slice(0, 60))) { const l = (play?.limits ?? []).filter((x) => all.includes(x)); return say(l.length > 0 ? l.map((x) => `- ${x}`).join('\n') : 'none') }
      if (all.includes(FOLD_RULES.slice(0, 60))) return say('What was asked:\nsee above\nDone so far:\nsee the record\nFacts to keep:\nsee the record\nStill open:\nthe rest')
      if (all.startsWith('Write a title for a piece of work')) return say(play ? `Work at ${play.key}` : 'New work')
      if (/question beside a job/.test(all)) return say(play?.beside ?? 'I do not know yet.')
      return say(play?.toHelper ?? 'I do not know.')
    }
    const tools = new Map(ask.tools.map((t) => [t.function.name, JSON.stringify(t.function.parameters ?? {})]))
    if (last.startsWith('Before this goes to the person, check it once') && tools.has('job__finish')) {
      // It stays with what it said when it ended the first time.
      const ended = ask.messages.flatMap((m) => m.tool_calls ?? []).findLast((c) => c.function.name === 'job__finish')
      return use([['job__finish', ended ? JSON.parse(ended.function.arguments) as unknown : { state: 'done' }]])
    }
    // A script that asks for something in the wrong shape would only make a line fail far away from here.
    const wrong = ask.messages.findLast((m) => m.role === 'tool' && /The details do not fit \(/.test(wordsOf(m)))
    if (wrong && play && !this.told.has(play.key)) { this.told.add(play.key); this.troubles.push(`${play.key}: ${wordsOf(wrong).slice(0, 300)}`) }
    if (!play) { this.troubles.push(`no script for: ${all.slice(-300)}`); return say('I have no script for this.') }
    const system = wordsOf(ask.messages[0]!)
    const aside = new Set(ask.messages.filter((m) => m.role === 'tool' && wordsOf(m).startsWith('Not done: the person wrote something new first')).map((m) => m.tool_call_id))
    const calls = ask.messages.flatMap((m) => m.tool_calls ?? []).filter((c) => !aside.has(c.id))
    const r = await play.answer({
      who: COWORKERS.find((c) => system.includes(c.instructions.slice(0, 80)))?.id ?? 'own', rules: system, last, all: ask.messages.slice(1).map(wordsOf).join('\n'),
      did: (tool) => calls.filter((c) => c.function.name === toModel(tool)).length, step: (tool) => calls.findLast((c) => c.function.name === toModel(tool))?.id ?? '',
      takes: (tool, detail) => (tools.get(toModel(tool)) ?? '').includes(`"${detail}":`), held: (name) => this.gate(name).done,
    })
    if (typeof r === 'string') return say(r)
    const next = r.use.map(([n, args]): [string, unknown] => [toModel(n), n === 'team.ask' && (tools.get('team__ask') ?? '').includes('its-own-tools') ? { why: 'same-time', ...(args as object) } : args])
    const away = next.find(([n]) => !tools.has(n))
    if (away && tools.has(OPEN)) {
      const group = away[0].slice(0, away[0].indexOf('__'))
      // One that was put aside because the person wrote first did not open anything.
      if (!calls.some((c) => c.function.name === OPEN && c.function.arguments.includes(`"${group}"`))) return use([[OPEN, { group }]])
    }
    if (away) this.troubles.push(`${play.key}: there is no tool ${away[0]}`)
    return use(next, r.text)
  }
}
