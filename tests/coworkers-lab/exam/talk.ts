// What a real model was told and what it said, question by question. Kept of a run that went wrong: only from it can one see
// whether the model, a tool, the engine or the exam was at fault.
import type { ModelCaller, ModelReply } from '../../../lib/coworkers/model-door'

type Ask = Pick<Parameters<ModelCaller>[1], 'messages'>

const MOST = { told: 1800, first: 6000, said: 4000, call: 2500, all: 90_000 }
const cut = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n)} [cut, ${s.length} characters in all]` : s)

export class Talk {
  private readonly parts: string[] = []
  heard(ask: Ask, r: ModelReply, ms: number): void {
    const last = ask.messages.map((m) => m.role).lastIndexOf('assistant')
    const told = ask.messages.slice(last + 1).map((m) => `[${m.role}] ${cut(m.text, last < 0 ? MOST.first : MOST.told)}`)
    this.parts.push([
      `--- question ${this.parts.length + 1} (${(ms / 1000).toFixed(1)} s, ${r.tokensIn} tokens in, ${r.tokensOut} out, ended with ${r.finish})`, ...told,
      `[THE MODEL] ${cut(r.text, MOST.said) || '(no words)'}`, ...r.toolCalls.map((c) => `[THE MODEL CALLS] ${c.name} ${cut(c.args, MOST.call)}`),
    ].join('\n'))
  }
  failed(ask: Ask, e: unknown): void {
    this.parts.push(`--- question ${this.parts.length + 1} got no answer: ${e instanceof Error ? e.message : String(e)}`)
  }
  /** The end is kept whole: there it went wrong. */
  text(): string { const all = this.parts.join('\n\n'); return all.length > MOST.all ? `[the beginning is cut]\n${all.slice(-MOST.all)}` : all }
}
