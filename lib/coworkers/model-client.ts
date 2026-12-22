/**
 * Speaks the common "chat completions" format used by our own Qwen server and nearly every outside service.
 * Outside addresses go through the safe fetcher; only models RIG marked private may use an inside address.
 */
import { z } from 'zod'

import { ModelFault, type ModelCaller, type ModelMessage } from './model-door'
import { wireSettings } from './model-settings'
import { OutboundError, outboundFetch, type OutboundDeps, type OutboundResponse } from './outbound'

/** Services give the thinking under one of two names. It is never part of the answer. */
const thought = { reasoning_content: z.string().nullish(), reasoning: z.string().nullish() }
const thoughtOf = (m: { reasoning_content?: string | null; reasoning?: string | null } | null | undefined): string => m?.reasoning_content ?? m?.reasoning ?? ''
const MOST_THOUGHT = 100_000

const replySchema = z.object({
  choices: z.array(z.object({
    finish_reason: z.string().nullish(),
    message: z.object({
      content: z.string().nullish(),
      ...thought,
      tool_calls: z.array(z.object({ id: z.string(), function: z.object({ name: z.string(), arguments: z.string() }) })).nullish(),
    }),
  })).min(1),
  usage: z.object({ prompt_tokens: z.number().int().min(0), completion_tokens: z.number().int().min(0) }),
})

/** Busy, restarting or out of time: it may answer later. */
const PASSING = new Set([408, 409, 425, 429])
/** How services say that the question was longer than the model can read. They all use their own words for it. */
const TOO_LONG = /context.{0,40}(?:length|size|window)|(?:prompt|input|request).{0,30}too (?:long|large)|too many (?:input )?tokens|maximum.{0,30}tokens|reduce the length/i

function faultFor(res: OutboundResponse): ModelFault {
  const said = `model service answered ${res.status}`
  if (res.status === 413 || (res.status === 400 && TOO_LONG.test(res.body.subarray(0, 4000).toString('utf8')))) return new ModelFault('too-long', said)
  return new ModelFault(PASSING.has(res.status) || res.status >= 500 ? 'away' : 'failed', said)
}

/**
 * Our own machines are asked to send the answer in pieces. It is still used only as a whole; but a machine that sends in
 * pieces notices at once when we hang up, so pressing Stop frees its place instead of leaving it busy for minutes.
 */
const chunkSchema = z.object({
  choices: z.array(z.object({
    finish_reason: z.string().nullish(),
    delta: z.object({
      content: z.string().nullish(),
      ...thought,
      tool_calls: z.array(z.object({ index: z.number().int().min(0).max(100), id: z.string().nullish(), function: z.object({ name: z.string().nullish(), arguments: z.string().nullish() }).nullish() })).nullish(),
    }).nullish(),
  })),
  usage: z.object({ prompt_tokens: z.number().int().min(0), completion_tokens: z.number().int().min(0) }).nullish(),
})

export function fromPieces(text: string): z.infer<typeof replySchema> {
  let content = ''
  let thinking = ''
  let finish: string | null = null
  let usage: { prompt_tokens: number; completion_tokens: number } | null = null
  const calls: Array<{ id: string; function: { name: string; arguments: string } }> = []
  for (const line of text.split(/\r?\n/)) {
    const data = /^data:\s?(.*)$/.exec(line)?.[1]?.trim()
    if (!data || data === '[DONE]') continue
    const piece = chunkSchema.parse(JSON.parse(data))
    usage = piece.usage ?? usage
    const [c] = piece.choices
    content += c?.delta?.content ?? ''
    thinking += thoughtOf(c?.delta)
    finish = c?.finish_reason ?? finish
    for (const t of c?.delta?.tool_calls ?? []) {
      const call = (calls[t.index] ??= { id: '', function: { name: '', arguments: '' } })
      call.id ||= t.id ?? ''
      call.function.name += t.function?.name ?? ''
      call.function.arguments += t.function?.arguments ?? ''
    }
  }
  // Ended without saying why it stopped: the line broke in the middle, so nothing of it may be used.
  if (finish === null || !usage) throw new ModelFault('away', 'the answer broke off')
  const whole = [...calls].map((c, i) => ({ id: c?.id || `call${i}`, function: { name: c?.function.name ?? '', arguments: c?.function.arguments ?? '' } }))
  return { choices: [{ finish_reason: finish, message: { content, reasoning_content: thinking, tool_calls: whole.length > 0 ? whole : null } }], usage }
}

export interface ModelClientConfig {
  /** Finds a stored key by name. Called at the moment of use; the key is never logged or returned. */
  keyFor: (keyRef: string) => Promise<string | null>
  outbound?: OutboundDeps
}

const FINISH: Record<string, 'stop' | 'length' | 'tool-calls'> = { stop: 'stop', length: 'length', tool_calls: 'tool-calls' }

function toWire(m: ModelMessage, keep: boolean): Record<string, unknown> {
  if (m.role === 'tool') return { role: 'tool', tool_call_id: m.callId, content: m.text }
  const thinking = keep && m.role === 'assistant' && m.thought ? { reasoning_content: m.thought } : {}
  if (m.role === 'assistant' && m.toolCalls?.length) {
    return { role: 'assistant', content: m.text || null, ...thinking, tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.args } })) }
  }
  if (m.role === 'user' && m.image) return { role: 'user', content: [{ type: 'text', text: m.text }, { type: 'image_url', image_url: { url: `data:${m.image.type};base64,${m.image.data}` } }] }
  return { role: m.role, content: m.text, ...thinking }
}

export function openAiStyleCaller(cfg: ModelClientConfig): ModelCaller {
  return async (model, ask, signal) => {
    const key = model.keyRef ? await cfg.keyFor(model.keyRef) : null
    if (model.keyRef && !key) throw new ModelFault('failed', 'the key for this model is missing')
    const pieces = model.isPrivate
    const keep = model.settings.thinking?.keep ?? false
    const res = await outboundFetch(
      `${model.address.replace(/\/+$/, '')}/chat/completions`,
      {
        method: 'POST', signal, httpsOnly: !model.isPrivate, maxRedirects: 0, timeoutMs: 10 * 60 * 1000, maxBytes: 20 * 1024 * 1024,
        headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify({
          model: model.remoteModel, max_tokens: ask.maxOutput, ...wireSettings(model.settings, ask.think), messages: ask.messages.map((m) => toWire(m, keep)),
          ...(pieces ? { stream: true, stream_options: { include_usage: true } } : {}),
          ...(ask.tools.length ? { tools: ask.tools.map((t) => ({ type: 'function', function: t })) } : {}),
        }),
      },
      model.isPrivate ? { ...cfg.outbound, allowAddress: () => true } : cfg.outbound,
    ).catch((e: unknown) => { throw e instanceof OutboundError && ['timeout', 'connection-failed', 'not-found'].includes(e.why) ? new ModelFault('away', e.message) : e })
    if (res.status !== 200) throw faultFor(res)
    const text = res.body.toString('utf8')
    const body = pieces && /^\s*(?:data:|:|event:)/.test(text) ? fromPieces(text) : replySchema.parse(JSON.parse(text))
    const [choice] = body.choices
    const thinking = keep ? thoughtOf(choice!.message).slice(-MOST_THOUGHT) : ''
    const calls = (choice!.message.tool_calls ?? []).map((c) => ({ id: c.id, name: c.function.name, args: c.function.arguments }))
    return {
      text: choice!.message.content ?? '', toolCalls: calls, finish: calls.length ? 'tool-calls' : FINISH[choice!.finish_reason ?? ''] ?? 'other',
      tokensIn: body.usage.prompt_tokens, tokensOut: body.usage.completion_tokens, ...(thinking ? { thought: thinking } : {}),
    }
  }
}
