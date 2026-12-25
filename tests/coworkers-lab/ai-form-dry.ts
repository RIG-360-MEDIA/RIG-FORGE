/** In place of the model: shows that both halves meet, and that the page the person offered is taken over. It fills in nothing. */
import type { ModelCaller } from '../../lib/coworkers/model-door'

export function dryModel(kind: 'a' | 'b'): { name: string; reads: number; writes: number; call: ModelCaller } {
  const turns = new Map<string, number>()
  const steps: Array<[string, object]> = [['tools__open', { group: 'site' }], ['site__here', {}]]
  return {
    name: 'dry, no model', reads: 60_000, writes: 4_000,
    call: async (_m, ask) => {
      const say = (text: string, call?: [string, object]) => ({ text, toolCalls: call ? [{ id: `d${Math.random()}`, name: call[0], args: JSON.stringify(call[1]) }] : [], finish: call ? 'tool-calls' as const : 'stop' as const, tokensIn: 10, tokensOut: 5 })
      const tools = (ask as { tools?: readonly unknown[] }).tools ?? []
      if (tools.length === 0) return say('none')
      const n = turns.get('job') ?? 0
      turns.set('job', n + 1)
      return kind === 'b' && n < steps.length ? say('', steps[n]) : say('Nothing was filled in. This was only a try of the lab.')
    },
  }
}
