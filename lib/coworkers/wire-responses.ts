/**
 * Asks OpenAI's models, at OpenAI itself or on Azure, through "responses". From https://developers.openai.com/api/docs, read
 * on 24 December 2026: their newest models no longer use tools in the older way of asking. Nothing is to be kept there
 * (`store: false`), so its thinking comes back locked and goes along with the next question.
 */
import { z } from 'zod'

import { ModelFault } from './model-door'
import { effortOf } from './model-settings'
import { seal, systemOf, unseal, writer, type Ask, type Wire } from './wire'

type Item = Record<string, unknown>
function items(ask: Ask, by: string): Item[] {
  return ask.messages.flatMap((m): Item[] => {
    if (m.role === 'system') return []
    if (m.role === 'tool') return [{ type: 'function_call_output', call_id: m.callId, output: m.text }]
    if (m.role === 'user') return [{ role: 'user', content: m.image ? [{ type: 'input_text', text: m.text }, { type: 'input_image', image_url: `data:${m.image.type};base64,${m.image.data}`, detail: 'auto' }] : m.text }]
    const calls = (m.toolCalls ?? []).map((c) => ({ type: 'function_call', call_id: c.id, name: c.name, arguments: c.args }))
    const said = m.text.trim() === '' && calls.length > 0 ? [] : [{ role: 'assistant', content: m.text || '(nothing)' }]
    return [...((unseal(m.thought, by)?.parts ?? []) as Item[]), ...said, ...calls]
  })
}

const count = z.number().int().min(0)
const reply = z.object({
  status: z.string(),
  incomplete_details: z.object({ reason: z.string().nullish() }).nullish(),
  error: z.object({ code: z.string().nullish() }).nullish(),
  output: z.array(z.looseObject({ type: z.string() })),
  usage: z.object({ input_tokens: count, output_tokens: count }).nullish(),
})
const message = z.object({ content: z.array(z.looseObject({ type: z.string() })) })
const call = z.object({ call_id: z.string(), name: z.string(), arguments: z.string() })
const PASSING = ['server_error', 'rate_limit_exceeded']

export const responsesWire: Wire = {
  path: () => '/responses',
  body: (m, ask) => {
    const system = systemOf(ask)
    const effort = effortOf(m.settings, ask.think)
    return {
      model: m.remoteModel, max_output_tokens: ask.maxOutput, store: false, ...(system ? { instructions: system } : {}), ...(effort ? { reasoning: { effort } } : {}), input: items(ask, writer(m)),
      // Not strict: then the forms of our tools would have to be written in another way.
      ...(ask.tools.length > 0 ? { tools: ask.tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.parameters, strict: false })) } : {}),
    }
  },
  read: (m, body) => {
    const r = reply.parse(body)
    if (r.status === 'failed') throw new ModelFault(r.error?.code === 'context_length_exceeded' ? 'too-long' : PASSING.includes(r.error?.code ?? '') ? 'away' : 'failed', 'the model service could not answer')
    // Half a call must never be carried out.
    const whole = r.status === 'completed'
    const text = r.output.filter((o) => o.type === 'message').flatMap((o) => message.parse(o).content).map((c) => String((c.type === 'output_text' ? c.text : c.type === 'refusal' ? c.refusal : '') ?? '')).join('')
    const calls = whole ? r.output.filter((o) => o.type === 'function_call').map((o) => call.parse(o)).map((c) => ({ id: c.call_id, name: c.name, args: c.arguments })) : []
    const first = r.output.findIndex((o) => o.type !== 'reasoning')
    const thinking = r.output.filter((o) => o.type === 'reasoning')
    // Without its locked part the service would look for it in its own store, and there is nothing there.
    const keeps = whole && first > 0 && thinking.length === first && thinking.every((o) => typeof o.encrypted_content === 'string')
    return {
      text, toolCalls: calls, finish: calls.length > 0 ? 'tool-calls' : whole ? 'stop' : r.incomplete_details?.reason === 'max_output_tokens' ? 'length' : 'other',
      tokensIn: r.usage?.input_tokens ?? 0, tokensOut: r.usage?.output_tokens ?? 0, ...(keeps ? seal({ by: writer(m), parts: thinking }) : {}),
    }
  },
}
