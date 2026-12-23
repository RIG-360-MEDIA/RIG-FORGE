// What a scripted coworker can tell from the talk alone. It keeps nothing in its head, like a real model: after a crash or a
// wait everything must follow from what it is shown.
import type { ModelCaller, ModelReply } from '../../../lib/coworkers/model-door'
import { LOOK_RULES } from '../../../lib/coworkers/second-look'

export type Said = Pick<ModelReply, 'text' | 'toolCalls' | 'finish'>
export const say = (text: string): Said => ({ text, toolCalls: [], finish: 'stop' })
export const call = (id: string, name: string, args: unknown): Said => ({ text: '', finish: 'tool-calls', toolCalls: [{ id, name, args: JSON.stringify(args) }] })
export const toModel = (name: string): string => name.replace('.', '__')

export interface Ears {
  /** Asked for something else than the next step: the second look, or a few words. Then this is the answer. */
  aside: Said | null
  /** Forge asks to look at the work once more before it goes to the person. */
  check: string | null
  /** What came back for each of its own calls, in order. Opening a group of tools does not count. */
  results: string[]
  /** The text of a tool that is in sight. */
  seen: (name: string) => string | null
  /** The call that brings the group of this tool into sight, when it is not and was not asked for yet. */
  open: (name: string) => Said | null
  /** How many calls it made in all, so each gets an id of its own. */
  made: number
}
/** `from`: only what came after this message counts for `results`. */
export function listen(ask: Parameters<ModelCaller>[1], from = 0): Ears {
  const made = ask.messages.flatMap((m) => (m.role === 'assistant' ? m.toolCalls ?? [] : []))
  const own = new Set(made.filter((t) => t.name !== 'tools__open').map((t) => t.id))
  const last = ask.messages.at(-1)?.text ?? ''
  const seen = (name: string): string | null => ask.tools.find((t) => t.name === toModel(name))?.description ?? null
  const asked = (name: string): boolean => made.some((t) => t.name === 'tools__open' && t.args.includes(`"${name.split('.')[0]}"`))
  return {
    aside: ask.tools.length > 0 ? null : say(ask.messages.some((m) => m.text.includes(LOOK_RULES.slice(0, 60))) ? '{"fit":"fits","why":"asked for"}' : 'none'),
    check: last.startsWith('Before this goes to the person, check it once') ? last : null,
    results: ask.messages.slice(from).flatMap((m) => (m.role === 'tool' && own.has(m.callId) ? [m.text] : [])),
    seen, made: made.length,
    open: (name) => (seen(name) === null && ask.tools.some((t) => t.name === 'tools__open') && !asked(name) ? call(`o${made.length}`, 'tools__open', { group: name.split('.')[0] }) : null),
  }
}
export const FINISHED = call('f', 'job__finish', { state: 'done' })
