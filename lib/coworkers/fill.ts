/**
 * What fills the model's memory at one call: rules, tools, what is remembered, the talk, and results. A model reads about
 * 60,000 tokens at once, so an admin has to see what eats them. Only counts are kept, never words.
 */
import { tokensOf } from './fold'
import { PARTS as REMEMBERED_PARTS } from './memory-parts'
import type { ModelAsk } from './model-door'

export const PARTS = ['rules', 'tools', 'memory', 'talk', 'results'] as const
export type Part = (typeof PARTS)[number]
export type Fill = Record<Part, number>

const NOTHING: Fill = { rules: 0, tools: 0, memory: 0, talk: 0, results: 0 }
/** What the runner puts under the request and under later messages, and what comes back from looking into what is remembered. */
const REMEMBERED = new RegExp(`\\n\\n(?:${REMEMBERED_PARTS.map(([, head]) => head.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\n<data>[^]*?\\n</data>`, 'g')
const FROM_MEMORY = /^(?:memory|knowledge|skills)__/
/** Each message also carries its role and marks. */
const FRAME = 6
const CALL_FRAME = 8

export function fillOf(ask: Pick<ModelAsk, 'messages' | 'tools'>): Fill {
  const called = new Map(ask.messages.flatMap((m) => (m.role === 'assistant' ? (m.toolCalls ?? []).map((c): [string, string] => [c.id, c.name]) : [])))
  return ask.messages.reduce<Fill>((f, m) => {
    const n = tokensOf(m.text) + FRAME
    if (m.role === 'system') return { ...f, rules: f.rules + n }
    if (m.role === 'tool') return FROM_MEMORY.test(called.get(m.callId) ?? '') ? { ...f, memory: f.memory + n } : { ...f, results: f.results + n }
    if (m.role === 'user') { const kept = tokensOf((m.text.match(REMEMBERED) ?? []).join('')); return { ...f, memory: f.memory + kept, talk: f.talk + n - kept } }
    return { ...f, talk: f.talk + n + tokensOf(m.thought ?? '') + (m.toolCalls ?? []).reduce((s, c) => s + tokensOf(c.args) + tokensOf(c.name) + CALL_FRAME, 0) }
  }, { ...NOTHING, tools: (ask.tools ?? []).reduce((s, t) => s + tokensOf(JSON.stringify(t)), 0) })
}
export const sumOf = (f: Fill): number => PARTS.reduce((n, p) => n + f[p], 0)
