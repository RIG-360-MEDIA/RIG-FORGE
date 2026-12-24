// A pretend internet with pretend model services on it. Each service checks the question by the rules in its own public pages
// (read on 24 December 2026) and answers in the form those pages show. Made by hand: no real call was ever made, no real key.
import { createHash } from 'node:crypto'
import http from 'node:http'
import https from 'node:https'
import type { AddressInfo } from 'node:net'
import { mock } from 'node:test'

import type { OutboundDeps } from '../../../lib/coworkers/outbound'

export interface Heard { host: string; path: string; method: string; headers: Record<string, string>; body: Record<string, unknown> }
export interface Said { status?: number; headers?: Record<string, string>; body: unknown; /** Never answers. */ silent?: true }
export interface Internet { heard: Heard[]; outbound: OutboundDeps; /** What each name is looked up as. Not listed: a public address. */ ips: Map<string, string[]>; hosts: Map<string, (h: Heard) => Said>; close: () => Promise<void> }

/** Every https request of this process ends at one local server. The check of addresses stays the real one. */
export async function pretendInternet(hosts: Record<string, (h: Heard) => Said>): Promise<Internet> {
  const heard: Heard[] = []
  const all = new Map(Object.entries(hosts))
  const server = http.createServer((q, s) => {
    let text = ''
    q.on('data', (c) => { text += String(c) }).on('end', () => {
      const h: Heard = { host: String(q.headers['x-meant-for']), path: q.url!, method: q.method!, headers: Object.fromEntries(Object.entries(q.headers).map(([k, v]) => [k, String(v)])), body: text === '' ? {} : JSON.parse(text) as Record<string, unknown> }
      heard.push(h)
      const said = all.get(h.host)?.(h) ?? { status: 404, body: { error: 'nobody lives here' } }
      if (said.silent) return
      s.writeHead(said.status ?? 200, { 'content-type': 'application/json', ...said.headers })
      s.end(typeof said.body === 'string' ? said.body : JSON.stringify(said.body))
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  const real = http.request
  const patched = mock.method(https, 'request', ((url: URL, o: http.RequestOptions, cb: (r: http.IncomingMessage) => void) =>
    real({ host: '127.0.0.1', port, path: url.pathname + url.search, method: o.method, signal: o.signal, agent: false, headers: { ...(o.headers as Record<string, string>), 'x-meant-for': url.hostname } }, cb)) as never)
  const ips = new Map<string, string[]>()
  return { heard, ips, hosts: all, outbound: { resolve: async (host) => ips.get(host) ?? ['93.184.216.34'] }, close: async () => { patched.mock.restore(); server.closeAllConnections(); await new Promise((r) => server.close(r)) } }
}

const print = (v: unknown): string => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16)
type Rec = Record<string, unknown>
const arr = (v: unknown): Rec[] => (Array.isArray(v) ? (v as Rec[]) : [])
/** What the pretend model does next, told by the test. */
export interface Move { text?: string; calls?: Array<{ name: string; args: Rec }>; think?: string; stop?: string }
export type Script = (turn: number, question: Heard) => Move

const bad = (message: string): Said => ({ status: 400, body: { type: 'error', error: { type: 'invalid_request_error', message } } })
let made = 0

/** Claude: thinking comes first, is signed, and the signature holds a fingerprint of all that stood before it. */
export function pretendClaude(script: Script, key = 'pretend-key-claude') {
  return (h: Heard): Said => {
    if (h.headers['x-api-key'] !== key) return { status: 401, body: { type: 'error', error: { type: 'authentication_error', message: `invalid x-api-key ${h.headers['x-api-key']}` } } }
    if (h.headers['anthropic-version'] !== '2026-10-21') return bad('anthropic-version')
    if (h.method === 'GET') return { body: { data: [{ type: 'model', id: 'claude-test-1', display_name: 'Claude Test', max_input_tokens: 200000, max_tokens: 64000, lifecycle: 'active', capabilities: { image_input: { supported: true }, effort: { supported: true, low: { supported: true }, medium: { supported: true }, high: { supported: true }, xhigh: null, max: { supported: false } } } }, { type: 'model', id: 'claude-gone', display_name: 'Gone', max_input_tokens: 1, max_tokens: 1, lifecycle: 'retired', capabilities: null }], has_more: false } }
    const b = h.body
    for (const k of Object.keys(b)) if (!['model', 'max_tokens', 'system', 'tools', 'messages', 'output_config'].includes(k)) return bad(`${k}: Extra inputs are not permitted`)
    const messages = arr(b.messages)
    if (messages[0]?.role !== 'user' || messages.at(-1)?.role !== 'user') return bad('This model does not support assistant message prefill')
    let signed: string | null = null
    for (const [i, m] of messages.entries()) {
      const content = arr(m.content)
      if (content.length === 0 || content.some((c) => c.type === 'text' && c.text === '')) return bad('text content blocks must be non-empty')
      const wanted = arr(messages[i - 1]?.content).filter((c) => c.type === 'tool_use').map((c) => c.id)
      const results = content.filter((c) => c.type === 'tool_result').map((c) => c.tool_use_id)
      if (m.role === 'user' && JSON.stringify([...wanted].sort()) !== JSON.stringify([...results].sort())) return bad('tool_use ids were found without tool_result blocks immediately after')
      if (results.length > 0 && content.findIndex((c) => c.type !== 'tool_result') !== -1 && content.findIndex((c) => c.type !== 'tool_result') < results.length) return bad('tool_result blocks must come first')
      for (const c of content.filter((x) => x.type === 'thinking')) {
        const [before, prev] = Buffer.from(String(c.signature), 'base64').toString('utf8').split(' ')
        if (before !== print([b.system ?? null, b.tools ?? null, messages.slice(0, i).map((x) => [x.role, arr(x.content).filter((y) => y.type !== 'thinking')])]) || (signed !== null && prev !== signed)) return bad(`messages.${i}.content.0: Invalid signature in thinking block: it is bound to a different conversation`)
        signed = String(c.signature).slice(0, 24)
      }
    }
    const move = script(messages.filter((m) => m.role === 'assistant').length, h)
    const signature = Buffer.from(`${print([b.system ?? null, b.tools ?? null, messages.map((x) => [x.role, arr(x.content).filter((y) => y.type !== 'thinking')])])} ${signed ?? 'none'} ${++made}`).toString('base64')
    const calls = (move.calls ?? []).map((c) => ({ type: 'tool_use', id: `toolu_${++made}`, name: c.name, input: c.args }))
    return { body: { id: `msg_${++made}`, type: 'message', role: 'assistant', model: b.model, content: [...(move.think === undefined ? [] : [{ type: 'thinking', thinking: move.think, signature }]), ...(move.text ? [{ type: 'text', text: move.text }] : []), ...calls], stop_reason: move.stop ?? (calls.length > 0 ? 'tool_use' : 'end_turn'), stop_sequence: null, usage: { input_tokens: 90, cache_creation_input_tokens: 0, cache_read_input_tokens: 10, output_tokens: 30 } } }
  }
}

/** OpenAI's "responses". Nothing is kept there, so its thinking must come with its locked part. */
export function pretendOpenAi(script: Script, key = 'pretend-key-openai', header = 'authorization') {
  return (h: Heard): Said => {
    if (h.headers[header] !== (header === 'authorization' ? `Bearer ${key}` : key)) return { status: 401, body: { error: { message: `Incorrect API key provided: ${h.headers[header]}`, code: 'invalid_api_key' } } }
    if (h.method === 'GET') return { body: { object: 'list', data: [{ id: 'gpt-test-1', object: 'model', created: 1, owned_by: 'x' }, { id: 'gpt-test-0', object: 'model' }] } }
    const b = h.body
    const wrong = (message: string): Said => ({ status: 400, body: { error: { message, type: 'invalid_request_error' } } })
    if (!h.path.endsWith('/responses')) return wrong('Function tools are not supported with this model here. Use the Responses API instead.')
    if (b.store !== false) return wrong('this test wants nothing to be kept')
    for (const k of Object.keys(b)) if (!['model', 'input', 'instructions', 'tools', 'max_output_tokens', 'store', 'reasoning'].includes(k)) return wrong(`Unknown parameter: '${k}'.`)
    const items = arr(b.input)
    const calls = new Set<unknown>()
    for (const [i, it] of items.entries()) {
      if (it.type === 'function_call') { if (it.id) return wrong('Item was provided without its required reasoning item'); JSON.parse(String(it.arguments)); calls.add(it.call_id) }
      if (it.type === 'function_call_output' && !calls.delete(it.call_id)) return wrong(`No tool call found for function call output with call_id ${String(it.call_id)}.`)
      if (it.type === 'reasoning') {
        if (!it.encrypted_content) return wrong(`Item with id '${String(it.id)}' not found. Items are not persisted when store is set to false.`)
        if (items[i + 1] === undefined || items[i + 1]!.role === 'user') return wrong('reasoning was provided without its required following item')
      }
    }
    if (calls.size > 0) return wrong(`No tool output found for function call ${[...calls].join(', ')}.`)
    const own = (i: Rec | undefined): boolean => i !== undefined && (i.role === 'assistant' || i.type === 'function_call' || i.type === 'reasoning')
    const move = script(items.filter((i, n) => own(i) && !own(items[n - 1])).length, h)
    const cut = move.stop === 'length'
    return { body: { id: `resp_${++made}`, object: 'response', status: cut ? 'incomplete' : 'completed', incomplete_details: cut ? { reason: 'max_output_tokens' } : null, error: null, model: b.model, output: [
      ...(move.think === undefined ? [] : [{ id: `rs_${++made}`, type: 'reasoning', summary: [], encrypted_content: `locked-${move.think}` }]),
      ...(move.text ? [{ id: `msg_${++made}`, type: 'message', status: 'completed', role: 'assistant', content: [{ type: 'output_text', annotations: [], text: move.text }] }] : []),
      ...(move.calls ?? []).map((c) => ({ id: `fc_${++made}`, call_id: `call_${++made}`, type: 'function_call', name: c.name, arguments: JSON.stringify(c.args), status: 'completed' })),
    ], usage: { input_tokens: 100, input_tokens_details: { cached_tokens: 0 }, output_tokens: 30, output_tokens_details: { reasoning_tokens: 12 }, total_tokens: 130 } } }
  }
}

/** Gemini: the first call of every round since the last words of the person must carry its signature. */
export function pretendGemini(script: Script, key = 'pretend-key-google') {
  return (h: Heard): Said => {
    const wrong = (message: string, status = 400): Said => ({ status, body: { error: { code: status, message, status: 'INVALID_ARGUMENT' } } })
    if (h.headers['x-goog-api-key'] !== key || h.path.includes('key=')) return wrong('API key not valid. Please pass a valid API key.', 403)
    if (h.method === 'GET') return { body: { models: [{ name: 'models/gemini-test-1', baseModelId: 'gemini-test-1', version: '1', displayName: 'Gemini Test', inputTokenLimit: 1048576, outputTokenLimit: 65536, supportedGenerationMethods: ['generateContent'] }, { name: 'models/embed-1', displayName: 'Embed', supportedGenerationMethods: ['embedContent'] }] } }
    if (h.path !== '/v1beta/models/gemini-test-1:generateContent') return wrong('not found', 404)
    const b = h.body
    for (const k of Object.keys(b)) if (!['contents', 'systemInstruction', 'tools', 'generationConfig'].includes(k)) return wrong(`Unknown name "${k}"`)
    const contents = arr(b.contents)
    const since = contents.map((c) => c.role === 'user' && arr(c.parts).some((p) => p.text !== undefined)).lastIndexOf(true)
    for (const [i, c] of contents.entries()) {
      const calls = arr(c.parts).filter((p) => p.functionCall)
      if (calls.length === 0) continue
      const next = arr(contents[i + 1]?.parts).filter((p) => p.functionResponse)
      if (next.length !== calls.length || next.some((p, n) => (p.functionResponse as Rec).name !== (calls[n]!.functionCall as Rec).name || (p.functionResponse as Rec).id !== (calls[n]!.functionCall as Rec).id)) return wrong('the number of function response parts must be equal to the number of function call parts')
      if (i > since && !calls[0]!.thoughtSignature) return wrong('Function call is missing a thought_signature in functionCall parts')
      if (calls.some((p) => p.thoughtSignature && !/^(sign-|skip_thought_signature_validator$)/.test(String(p.thoughtSignature)))) return wrong('Corrupted thought signature')
    }
    const move = script(contents.filter((c) => c.role === 'model').length, h)
    if (move.stop === 'blocked') return { body: { promptFeedback: { blockReason: 'SAFETY' }, usageMetadata: { promptTokenCount: 100, totalTokenCount: 100 } } }
    const parts = [...(move.think ? [{ text: move.think, thought: true }] : []), ...(move.text ? [{ text: move.text }] : []), ...(move.calls ?? []).map((c, i) => ({ functionCall: { id: `fn-${++made}`, name: c.name, args: c.args }, ...(i === 0 ? { thoughtSignature: `sign-${++made}` } : {}) }))]
    return { body: { candidates: [{ index: 0, content: { role: 'model', parts }, finishReason: move.stop ?? 'STOP' }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, thoughtsTokenCount: 10, totalTokenCount: 130 }, modelVersion: 'x' } }
  }
}

/** The common way: Groq, Cerebras, OpenRouter and most others. */
export function pretendChat(script: Script, key: string, models: Rec[]) {
  return (h: Heard): Said => {
    if (h.headers.authorization !== `Bearer ${key}`) return { status: 401, body: { error: { message: `Invalid API Key ${h.headers.authorization}` } } }
    if (h.method === 'GET') return { body: { object: 'list', data: models } }
    if (!h.path.endsWith('/chat/completions')) return { status: 404, body: {} }
    const move = script(arr(h.body.messages).filter((m) => m.role === 'assistant').length, h)
    const calls = (move.calls ?? []).map((c) => ({ id: `call_${++made}`, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } }))
    return { body: { id: 'x', object: 'chat.completion', model: h.body.model, choices: [{ index: 0, finish_reason: move.stop ?? (calls.length > 0 ? 'tool_calls' : 'stop'), message: { role: 'assistant', content: move.text ?? null, ...(calls.length > 0 ? { tool_calls: calls } : {}) } }], usage: { prompt_tokens: 100, completion_tokens: 30, total_tokens: 130 } } }
  }
}
export const GROQ_LIST = [{ id: 'groq-test-1', object: 'model', active: true, context_window: 131072, max_completion_tokens: 32768 }, { id: 'groq-off', object: 'model', active: false, context_window: 1 }]
export const OPENROUTER_LIST = [
  { id: 'maker/router-test-1', name: 'Maker: Test One', context_length: 128000, architecture: { input_modalities: ['text', 'image'] }, pricing: { prompt: '0.0000025', completion: '0.00001', request: '0', image: '0' }, top_provider: { max_completion_tokens: 16384 }, supported_parameters: ['tools', 'temperature'] },
  { id: 'openrouter/auto', name: 'Auto', context_length: 2000000, architecture: null, pricing: { prompt: '-1', completion: '-1' }, top_provider: { max_completion_tokens: null }, supported_parameters: [] },
]
