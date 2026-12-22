/**
 * Speaks the common "chat completions" format used by our own Qwen server and nearly every outside service.
 * Outside addresses go through the safe fetcher; only models RIG marked private may use an inside address.
 */
import { z } from 'zod'

import type { ModelCaller, ModelMessage } from './model-door'
import { outboundFetch, type OutboundDeps } from './outbound'

const replySchema = z.object({
  choices: z.array(z.object({
    finish_reason: z.string().nullish(),
    message: z.object({
      content: z.string().nullish(),
      tool_calls: z.array(z.object({ id: z.string(), function: z.object({ name: z.string(), arguments: z.string() }) })).nullish(),
    }),
  })).min(1),
  usage: z.object({ prompt_tokens: z.number().int().min(0), completion_tokens: z.number().int().min(0) }),
})

export class ModelServiceError extends Error {
  constructor(readonly status: number) {
    super(`model service answered ${status}`)
  }
}

export interface ModelClientConfig {
  /** Finds a stored key by name. Called at the moment of use; the key is never logged or returned. */
  keyFor: (keyRef: string) => Promise<string | null>
  outbound?: OutboundDeps
}

const FINISH: Record<string, 'stop' | 'length' | 'tool-calls'> = { stop: 'stop', length: 'length', tool_calls: 'tool-calls' }

function toWire(m: ModelMessage): Record<string, unknown> {
  if (m.role === 'tool') return { role: 'tool', tool_call_id: m.callId, content: m.text }
  if (m.role === 'assistant' && m.toolCalls?.length) {
    return { role: 'assistant', content: m.text || null, tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.args } })) }
  }
  return { role: m.role, content: m.text }
}

export function openAiStyleCaller(cfg: ModelClientConfig): ModelCaller {
  return async (model, ask, signal) => {
    const key = model.keyRef ? await cfg.keyFor(model.keyRef) : null
    if (model.keyRef && !key) throw new Error('the key for this model is missing')
    const res = await outboundFetch(
      `${model.address.replace(/\/+$/, '')}/chat/completions`,
      {
        method: 'POST', signal, httpsOnly: !model.isPrivate, maxRedirects: 0, timeoutMs: 10 * 60 * 1000, maxBytes: 20 * 1024 * 1024,
        headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify({
          model: model.remoteModel, max_tokens: ask.maxOutput, temperature: 0, messages: ask.messages.map(toWire),
          ...(ask.tools.length ? { tools: ask.tools.map((t) => ({ type: 'function', function: t })) } : {}),
        }),
      },
      model.isPrivate ? { ...cfg.outbound, allowAddress: () => true } : cfg.outbound,
    )
    if (res.status !== 200) throw new ModelServiceError(res.status)
    const body = replySchema.parse(JSON.parse(res.body.toString('utf8')))
    const [choice] = body.choices
    const calls = (choice!.message.tool_calls ?? []).map((c) => ({ id: c.id, name: c.function.name, args: c.function.arguments }))
    return {
      text: choice!.message.content ?? '', toolCalls: calls, finish: calls.length ? 'tool-calls' : FINISH[choice!.finish_reason ?? ''] ?? 'other',
      tokensIn: body.usage.prompt_tokens, tokensOut: body.usage.completion_tokens,
    }
  }
}
