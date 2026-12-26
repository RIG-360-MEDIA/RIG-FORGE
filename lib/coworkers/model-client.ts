/**
 * Speaks the common "chat completions" format used by our own Qwen server and nearly every outside service.
 * Outside addresses go through the safe fetcher; only models RIG marked private may use an inside address.
 */
import { z } from 'zod'

import { tokensOf } from './fold'
import { ModelFault, type ModelCaller, type ModelMessage, type ModelReply, type ModelRow } from './model-door'
import { opensAt } from './model-hours'
import { thinks, wireSettings } from './model-settings'
import { readSize, type SizeReader } from './model-size'
import { OutboundError, outboundFetch, type OutboundDeps, type OutboundResponse } from './outbound'
import { beforeRepeats } from './repair'
import { listAddress, readOffers } from './service-list'
import { headersFor, serviceOf, type Speaks } from './services'
import { isSealed, type Wire } from './wire'
import { claudeWire } from './wire-claude'
import { geminiWire } from './wire-gemini'
import { responsesWire } from './wire-responses'

/** Services with a form of their own. Models on our own machines are always asked in the common one. */
const OWN_FORM: Partial<Record<Speaks, Wire>> = { claude: claudeWire, responses: responsesWire, gemini: geminiWire }
const ownForm = (m: ModelRow): Wire | null => OWN_FORM[(m.isPrivate ? null : serviceOf(m.service))?.speaks ?? 'chat'] ?? null

/** Services give the thinking under one of two names. It is never part of the answer. */
const thought = { reasoning_content: z.string().nullish(), reasoning: z.string().nullish() }
const thoughtOf = (m: { reasoning_content?: string | null; reasoning?: string | null } | null | undefined): string => m?.reasoning_content ?? m?.reasoning ?? ''
const MOST_THOUGHT = 100_000
/** A long question is read for a while before the first word comes. After that a machine at work never pauses as long as `nextMs`. But some hand over what goes into a tool only when it is whole: a long report is minutes of silence. */
const PACE = { firstMs: 6 * 60_000, nextMs: 120_000, toolMs: 10 * 60_000 }
/** A machine that is busy or restarts is asked again after these pauses. Then the job waits, and tries again later by itself. */
const AGAIN_MS = [1000, 3000, 9000]
/** How often the growing answer is looked at, and how much of its end. */
const LOOK_EVERY = 1500
const LOOK_AT = 12_000
/** In the details of a call, tables and lists repeat for good reasons. Only this much of exactly the same, letter for letter, is a circle. */
const SAME_IN_CALL = 4000
export function callInCircles(args: string): boolean {
  if (args.length < SAME_IN_CALL + 200) return false
  const end = args.slice(-200)
  const before = args.lastIndexOf(end, args.length - 201)
  const size = args.length - 200 - before
  return before >= 0 && size * 3 <= SAME_IN_CALL && args.slice(-SAME_IN_CALL) === args.slice(-SAME_IN_CALL - size, -size)
}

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
  return new ModelFault(PASSING.has(res.status) || res.status >= 500 ? 'away' : 'failed', said, res.status === 429 || res.status >= 500)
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

/** Watches the answer while it comes: one that goes round in circles is ended there, so it does not hold the machine for minutes. */
export class PieceWatch {
  private rest = ''
  private readonly said = { content: '', thinking: '' }
  private looked = { content: 0, thinking: 0 }
  private args = ''
  private argsLooked = 0
  circles = false

  see(piece: string): boolean {
    const lines = (this.rest + piece).split(/\r?\n/)
    this.rest = lines.pop() ?? ''
    for (const line of lines) {
      const data = /^data:\s?(\{.*)$/.exec(line)?.[1]
      if (!data) continue
      try {
        const got = chunkSchema.safeParse(JSON.parse(data))
        const delta = got.success ? got.data.choices[0]?.delta : null
        this.said.content += delta?.content ?? ''
        this.said.thinking += thoughtOf(delta)
        for (const t of delta?.tool_calls ?? []) this.args = (t.function?.name ? '' : this.args) + (t.function?.arguments ?? '')
        if (this.args.length < this.argsLooked) this.argsLooked = 0
      } catch { /* read again as a whole at the end, where a fault counts */ }
    }
    for (const k of ['content', 'thinking'] as const) {
      if (this.said[k].length - this.looked[k] < LOOK_EVERY) continue
      this.looked[k] = this.said[k].length
      if (beforeRepeats(this.said[k].slice(-LOOK_AT)) !== null) this.circles = true
    }
    if (this.args.length - this.argsLooked >= LOOK_EVERY) {
      this.argsLooked = this.args.length
      if (callInCircles(this.args.slice(-LOOK_AT))) this.circles = true
    }
    return this.circles
  }
}

/** `ended`: we closed the line ourselves, so the last piece may be half and the reason for the end is missing. */
export function fromPieces(text: string, ended = false): z.infer<typeof replySchema> {
  let content = ''
  let thinking = ''
  let finish: string | null = null
  let usage: { prompt_tokens: number; completion_tokens: number } | null = null
  const calls: Array<{ id: string; function: { name: string; arguments: string } }> = []
  for (const line of ended ? text.slice(0, text.lastIndexOf('\n') + 1).split(/\r?\n/) : text.split(/\r?\n/)) {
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
  // A call that was still being written is left out: the engine must never see half of one.
  if (ended) return { choices: [{ finish_reason: 'length', message: { content, reasoning_content: thinking } }], usage: usage ?? { prompt_tokens: 0, completion_tokens: tokensOf(content + thinking) } }
  // Ended without saying why it stopped: the line broke in the middle, so nothing of it may be used.
  if (finish === null || !usage) throw new ModelFault('away', 'the answer broke off', true)
  const whole = [...calls].map((c, i) => ({ id: c?.id || `call${i}`, function: { name: c?.function.name ?? '', arguments: c?.function.arguments ?? '' } }))
  return { choices: [{ finish_reason: finish, message: { content, reasoning_content: thinking, tool_calls: whole.length > 0 ? whole : null } }], usage }
}

export interface ModelClientConfig {
  /** Finds a stored key by name. Called at the moment of use; the key is never logged or returned. */
  keyFor: (keyRef: string, model: Pick<ModelRow, 'organizationId' | 'id'>) => Promise<string | null>
  outbound?: OutboundDeps
  /** For our own machines: how long until the first sign, and at most between two. */
  pace?: { firstMs: number; nextMs: number; toolMs: number }
  /** The pauses before it is asked again. */
  againMs?: readonly number[]
  now?: () => number
}

const FINISH: Record<string, 'stop' | 'length' | 'tool-calls'> = { stop: 'stop', length: 'length', tool_calls: 'tool-calls' }

function toWire(m: ModelMessage, keep: boolean): Record<string, unknown> {
  if (m.role === 'tool') return { role: 'tool', tool_call_id: m.callId, content: m.text }
  const thinking = keep && m.role === 'assistant' && m.thought && !isSealed(m.thought) ? { reasoning_content: m.thought } : {}
  if (m.role === 'assistant' && m.toolCalls?.length) {
    return { role: 'assistant', content: m.text || null, ...thinking, tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.args } })) }
  }
  if (m.role === 'user' && m.image) return { role: 'user', content: [{ type: 'text', text: m.text }, { type: 'image_url', image_url: { url: `data:${m.image.type};base64,${m.image.data}` } }] }
  return { role: m.role, content: m.text, ...thinking }
}

/** What the machine itself says it reads at once: see model-size.ts. */
export function sizeReader(cfg: ModelClientConfig): SizeReader {
  return async (model, signal) => {
    const key = model.keyRef ? await cfg.keyFor(model.keyRef, model) : null
    const service = model.isPrivate ? null : serviceOf(model.service)
    const get = async (url: string): Promise<unknown> => {
      try {
        const res = await outboundFetch(url, { signal, httpsOnly: !model.isPrivate, maxRedirects: 0, timeoutMs: 4000, maxBytes: 4 * 1024 * 1024, headers: headersFor(service, key) }, model.isPrivate ? { ...cfg.outbound, allowAddress: () => true } : cfg.outbound)
        return res.status === 200 ? JSON.parse(res.body.toString('utf8')) as unknown : null
      } catch {
        // Not every server knows this question. "It does not say" is the honest answer then, and the list's number is used.
        return null
      }
    }
    if (!service) return readSize(model, get)
    const list = await get(listAddress(service, model.address))
    try { return list === null ? null : readOffers(service, list).find((o) => o.id === model.remoteModel)?.reads ?? null } catch { return null }
  }
}

const pause = (ms: number, signal: AbortSignal): Promise<void> => new Promise((resolve) => {
  const end = (): void => { clearTimeout(t); signal.removeEventListener('abort', end); resolve() }
  const t = setTimeout(end, ms)
  signal.addEventListener('abort', end, { once: true })
})
/** Our own machine costs nothing to ask twice. An outside service may have done the work and charged for it, unless it said that it did not begin. */
export const mayAskAgain = (e: unknown, m: Pick<ModelRow, 'isPrivate'>): boolean => e instanceof ModelFault && e.soon && (m.isPrivate || /answered (?:429|503)$/.test(e.message))
const nothingSaid = (r: ModelReply): boolean => r.text.trim() === '' && r.toolCalls.length === 0 && !r.circles

export function openAiStyleCaller(cfg: ModelClientConfig): ModelCaller {
  const once = askOnce(cfg)
  const patient: ModelCaller = async (model, ask, signal, how) => {
    // By its hours it is off, so silence is no accident: no use knocking four times.
    const pauses = how?.once || how?.firstMs || model.settings.hours && opensAt(model.settings.hours, new Date((cfg.now ?? Date.now)())) ? [] : cfg.againMs ?? AGAIN_MS
    for (let i = 0; ; i++) {
      try {
        return await once(model, ask, signal, how)
      } catch (e) {
        if (i >= pauses.length || signal.aborted || !mayAskAgain(e, model)) throw e
        // Stopped meanwhile: the next try ends at once, before anything is sent.
        await pause(pauses[i]!, signal)
      }
    }
  }
  return async (model, ask, signal, how) => {
    const first = await patient(model, ask, signal, how)
    if (!model.isPrivate || !thinks(model.settings, ask.think) || !nothingSaid(first) || signal.aborted) return first
    // The thinking took all the room and nothing was said. Once more, with twice the room, as far as the machine has it.
    const room = Math.min(ask.maxOutput * 2, model.contextTokens - first.tokensIn - 200)
    if (room <= ask.maxOutput) return first
    const second = await patient(model, { ...ask, maxOutput: room }, signal)
    return { ...second, tokensIn: first.tokensIn + second.tokensIn, tokensOut: first.tokensOut + second.tokensOut }
  }
}

function askOnce(cfg: ModelClientConfig): ModelCaller {
  return async (model, ask, signal, how) => {
    const key = model.keyRef ? await cfg.keyFor(model.keyRef, model) : null
    if (model.keyRef && !key) throw new ModelFault('failed', 'the key for this model is missing')
    const own = ownForm(model)
    const pieces = model.isPrivate
    const keep = model.settings.thinking?.keep ?? false
    const watch = pieces ? new PieceWatch() : null
    const { toolMs, ...plain } = cfg.pace ?? PACE
    const pace = ask.tools.length ? { ...plain, nextMs: toolMs } : plain
    const utf8 = new TextDecoder()
    const question = own ? own.body(model, ask) : {
      model: model.remoteModel, max_tokens: ask.maxOutput, ...wireSettings(model.settings, ask.think), messages: ask.messages.map((m) => toWire(m, keep)),
      ...(pieces ? { stream: true, stream_options: { include_usage: true } } : {}),
      ...(ask.tools.length ? { tools: ask.tools.map((t) => ({ type: 'function', function: t })) } : {}),
    }
    const res = await outboundFetch(
      `${model.address.replace(/\/+$/, '')}${own ? own.path(model) : '/chat/completions'}`,
      {
        method: 'POST', signal, httpsOnly: !model.isPrivate, maxRedirects: 0, timeoutMs: 15 * 60 * 1000, maxBytes: 20 * 1024 * 1024,
        ...(watch ? { pace: how?.firstMs ? { ...pace, firstMs: Math.min(how.firstMs, pace.firstMs) } : pace, enough: (p: Buffer) => watch.see(utf8.decode(p, { stream: true })) } : {}),
        headers: { 'content-type': 'application/json', ...headersFor(model.isPrivate ? null : serviceOf(model.service), key) },
        body: JSON.stringify(question),
      },
      model.isPrivate ? { ...cfg.outbound, allowAddress: () => true } : cfg.outbound,
    ).catch((e: unknown) => { throw e instanceof OutboundError && ['timeout', 'connection-failed', 'not-found'].includes(e.why) ? new ModelFault('away', e.message, e.why === 'connection-failed') : e })
    if (res.status !== 200) throw faultFor(res)
    const text = res.body.toString('utf8')
    // A service that gives our key back in its answer would put it on the page and into the record.
    if (!model.isPrivate && key && text.includes(key)) throw new ModelFault('failed', 'the model service gave the key back')
    if (own) return own.read(model, JSON.parse(text), question)
    const body = pieces && /^\s*(?:data:|:|event:)/.test(text) ? fromPieces(text, watch?.circles) : replySchema.parse(JSON.parse(text))
    const [choice] = body.choices
    const thinking = keep ? thoughtOf(choice!.message).slice(-MOST_THOUGHT) : ''
    const calls = (choice!.message.tool_calls ?? []).map((c) => ({ id: c.id, name: c.function.name, args: c.function.arguments }))
    return {
      text: choice!.message.content ?? '', toolCalls: calls, finish: calls.length ? 'tool-calls' : FINISH[choice!.finish_reason ?? ''] ?? 'other',
      tokensIn: body.usage.prompt_tokens, tokensOut: body.usage.completion_tokens, ...(thinking ? { thought: thinking } : {}), ...(watch?.circles ? { circles: true as const } : {}),
    }
  }
}
