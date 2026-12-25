/**
 * Asks Claude models in their own form. From https://platform.claude.com/docs/en/api/messages, version 2026-10-21, read on
 * 24 December 2026: the rules stand apart, all results of one round go in one message before any words, and nothing is said
 * about warmth. Its thinking comes back locked and is tied to everything that stood before it. If something there has
 * changed since, sending it again is an error, so each one is checked here first and left out when it no longer fits.
 */
import { z } from 'zod'

import { effortOf } from './model-settings'
import { argsAsObject, printOf, seal, systemOf, unseal, writer, type Ask, type Sealed, type Wire } from './wire'

type Block = Record<string, unknown> & { type: string }
interface Turn { role: 'user' | 'assistant'; content: Block[] }
interface Sent { system?: string; tools?: unknown[]; messages: Turn[] }

const THINKING = ['thinking', 'redacted_thinking']
const MOST_TAIL = 6000
const isThinking = (b: Block): boolean => THINKING.includes(b.type)
const words = (text: string): Block => ({ type: 'text', text })

/** What the service compares. The thinking itself is not part of it. */
const printBefore = (sent: Pick<Sent, 'system' | 'tools'>, before: readonly Turn[]): string =>
  printOf([sent.system ?? null, sent.tools ?? null, before.map((t) => [t.role, t.content.filter((b) => !isThinking(b))])])

function plainTurns(ask: Ask): Array<Turn & { thought?: string }> {
  const out: Array<Turn & { thought?: string }> = []
  for (const m of ask.messages) {
    if (m.role === 'system') continue
    if (m.role === 'assistant') {
      const content = [...(m.text.trim() === '' ? [] : [words(m.text)]), ...(m.toolCalls ?? []).map((c): Block => ({ type: 'tool_use', id: c.id, name: c.name, input: argsAsObject(c.args) }))]
      out.push({ role: 'assistant', content: content.length > 0 ? content : [words('(nothing)')], ...(m.thought ? { thought: m.thought } : {}) })
      continue
    }
    const content: Block[] = m.role === 'tool' ? [{ type: 'tool_result', tool_use_id: m.callId, content: m.text }]
      : [...(m.image ? [{ type: 'image', source: { type: 'base64', media_type: m.image.type, data: m.image.data } }] : []), words(m.text || '(nothing)')]
    const last = out.at(-1)
    if (last?.role === 'user') last.content.push(...content)
    else out.push({ role: 'user', content })
  }
  if (out.at(-1)?.role === 'assistant') out.push({ role: 'user', content: [words('Go on.')] })
  return out
}

/**
 * Puts back the thinking that still fits. Forge adds a short note at the end of each question and takes it out again
 * afterwards; where such a note is all that is missing, it is put back too. The run that is kept has no holes.
 */
function withThinking(by: string, head: Pick<Sent, 'system' | 'tools'>, turns: Array<Turn & { thought?: string }>): Turn[] {
  const now: Turn[] = turns.map(({ role, content }) => ({ role, content }))
  const fits: Array<{ at: number; s: Sealed }> = []
  turns.forEach((t, at) => {
    const s = unseal(t.thought, by)
    if (!s) return
    const before = now.slice(0, at)
    const last = before.at(-1)
    if (printBefore(head, before) === s.mark) fits.push({ at, s })
    else if (s.tail && last?.role === 'user') {
      const more = [...before.slice(0, -1), { ...last, content: [...last.content, words(s.tail)] }]
      if (printBefore(head, more) !== s.mark) return
      now[at - 1] = more.at(-1)!
      fits.push({ at, s })
    }
  })
  // Later ones say which came before them. From the newest back, as long as each names the one before.
  let from = fits.length - 1
  while (from > 0 && fits[from]!.s.prev === printOf(fits[from - 1]!.s.parts)) from -= 1
  for (const { at, s } of from < 0 ? [] : fits.slice(from)) now[at] = { role: 'assistant', content: [...(s.parts as Block[]), ...now[at]!.content] }
  return now
}

const count = z.number().int().min(0)
const reply = z.object({
  content: z.array(z.looseObject({ type: z.string() })),
  stop_reason: z.string().nullable(),
  usage: z.object({ input_tokens: count, output_tokens: count, cache_creation_input_tokens: count.nullish(), cache_read_input_tokens: count.nullish() }),
})
const FINISH: Record<string, 'stop' | 'length'> = { end_turn: 'stop', stop_sequence: 'stop', max_tokens: 'length', model_context_window_exceeded: 'length' }

export const claudeWire: Wire = {
  path: () => '/messages',
  body: (m, ask) => {
    const system = systemOf(ask)
    const head = { ...(system ? { system } : {}), ...(ask.tools.length > 0 ? { tools: ask.tools.map((t) => ({ name: t.name, description: t.description, input_schema: { type: 'object', ...t.parameters } })) } : {}) }
    const effort = effortOf(m.settings, ask.think)
    return { model: m.remoteModel, max_tokens: ask.maxOutput, ...head, ...(effort ? { output_config: { effort } } : {}), messages: withThinking(writer(m), head, plainTurns(ask)) }
  },
  read: (m, body, sent) => {
    const r = reply.parse(body)
    const blocks = r.content as Block[]
    // It was not willing to answer. What it had written until then may not be used.
    const refused = r.stop_reason === 'refusal'
    const text = refused ? '' : blocks.filter((b) => b.type === 'text').map((b) => String(b.text ?? '')).join('')
    // Only then is every call whole.
    const calls = r.stop_reason === 'tool_use' ? blocks.filter((b) => b.type === 'tool_use').map((b) => ({ id: String(b.id), name: String(b.name), args: JSON.stringify(b.input ?? {}) })) : []
    const u = r.usage
    return {
      text, toolCalls: calls, finish: calls.length > 0 ? 'tool-calls' : FINISH[r.stop_reason ?? ''] ?? 'other',
      tokensIn: u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0), tokensOut: u.output_tokens,
      ...(refused ? {} : keep(writer(m), blocks, sent as Sent)),
    }
  },
}

function keep(by: string, blocks: readonly Block[], sent: Sent): { thought?: string } {
  const first = blocks.findIndex((b) => !isThinking(b))
  const parts = first < 0 ? [...blocks] : blocks.slice(0, first)
  // Thinking in the middle of an answer stands between words that Forge puts together. It cannot be put back in its place.
  if (parts.length !== blocks.filter(isThinking).length) return {}
  const last = sent.messages.at(-1)!.content.at(-1)!
  const before = sent.messages.filter((t) => t.role === 'assistant' && t.content.some(isThinking)).at(-1)
  return seal({ by, parts, mark: printBefore(sent, sent.messages), prev: before ? printOf(before.content.filter(isThinking)) : null, ...(last.type === 'text' && String(last.text).length <= MOST_TAIL ? { tail: String(last.text) } : {}) })
}
