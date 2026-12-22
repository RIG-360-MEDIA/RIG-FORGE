/**
 * How Forge speaks with a tool server (MCP). There are two ways. The new one (2026-07-28) has no greeting: every message
 * stands alone and says who is speaking. The old one greets first and keeps a session. The new way is tried first, always
 * with a harmless question (the list of tools), so a change or send never has to guess.
 */
import { z } from 'zod'

import type { OutboundResponse } from './outbound'
import { fieldKind } from './refusals'
import { NotDoneError, ToolSaid } from './tools'

export const NEW = '2026-07-28'
export const OLD = '2025-06-18'
export type Way = 'new' | 'old'
export type Post = (body: string, headers: Record<string, string>) => Promise<OutboundResponse>
export interface ServerTool { name: string; description: string; inputSchema: Record<string, unknown>; outputSchema: Record<string, unknown> | null }
/** What a server wants to know first, and its own sealed note that must go back exactly as it came. */
export interface Asked { asks: Record<string, { message: string; schema: Record<string, unknown> }>; state: string | null }
export type Given = { asked: Asked; answers: Readonly<Record<string, Record<string, unknown>>> }
export interface McpTalk {
  way: Way
  list: () => Promise<ServerTool[]>
  call: (tool: { name: string; schema: Record<string, unknown> }, args: Record<string, unknown>, given?: Given) => Promise<string>
}

const WHO = { name: 'RIG Forge', version: '1' }
/** Forms only: a page to sign in on is for the person, never through a coworker. */
const META = { 'io.modelcontextprotocol/protocolVersion': NEW, 'io.modelcontextprotocol/clientInfo': WHO, 'io.modelcontextprotocol/clientCapabilities': { elicitation: { form: {} } } }
const NEW_FAULTS = [-32020, -32021, -32022]
const MAX_PAGES = 10
const MAX_STATE = 16_000

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const answerShape = z.object({ id: z.unknown(), result: z.unknown().optional(), error: z.object({ code: z.number(), message: z.string(), data: z.unknown() }).partial().optional() })
type Answer = z.infer<typeof answerShape>

/** The answer comes as one message, or as a short stream of messages. `loose`: an error may come without its number. */
function readAnswer(res: OutboundResponse, id: number, loose = false): Answer | null {
  const text = res.body.toString('utf8')
  const parts = /text\/event-stream/i.test(res.headers['content-type'] ?? '')
    ? text.split(/\r?\n\r?\n/).map((e) => e.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n')).filter((d) => d !== '')
    : [text]
  for (const part of parts) {
    try {
      const m = answerShape.safeParse(JSON.parse(part))
      if (m.success && (m.data.id === id || (loose && m.data.error !== undefined && (m.data.id === null || m.data.id === undefined)))) return m.data
    } catch { /* another message in the stream */ }
  }
  return null
}

/** Refused at the door, so nothing ran. */
const turnedAway = (status: number): boolean => status >= 400 && status < 500 && status !== 408
const doorFault = (status: number): NotDoneError => new NotDoneError(status === 401 || status === 403 ? 'key-refused' : `answered-${status}`)
const quiet = (e: unknown): Error => (e instanceof NotDoneError ? e : new NotDoneError('tool-not-answering'))

/** Words in a header must be plain letters; anything else is wrapped, as the standard says. */
export function headerValue(v: string): string {
  return /^[\x21-\x7e](?:[\x20-\x7e]*[\x21-\x7e])?$/.test(v) && !/^=\?base64\?.*\?=$/.test(v) ? v : `=?base64?${Buffer.from(v, 'utf8').toString('base64')}?=`
}

interface Mirror { header: string; path: string[] }
/** Details a server wants repeated in the headers. Null when it asks for that in a way the standard forbids: then the tool is left out. */
export function mirrors(schema: Record<string, unknown>): Mirror[] | null {
  const found: Mirror[] = []
  let count = 0
  const walk = (s: Record<string, unknown>, path: string[]): boolean => {
    for (const [k, v] of Object.entries(isRecord(s.properties) ? s.properties : {})) {
      if (!isRecord(v)) continue
      const h = v['x-mcp-header']
      if (h !== undefined) {
        if (typeof h !== 'string' || !/^[\w!#$%&'*+.^`|~-]{1,60}$/.test(h) || !['string', 'integer', 'boolean'].includes(String(v.type)) || found.some((f) => f.header.toLowerCase() === h.toLowerCase())) return false
        found.push({ header: h, path: [...path, k] })
      }
      if (!walk(v, [...path, k])) return false
    }
    return true
  }
  const all = JSON.stringify(schema, (k, v: unknown) => { if (k === 'x-mcp-header') count += 1; return v })
  return all !== undefined && walk(schema, []) && found.length === count ? found : null
}
function mirrored(schema: Record<string, unknown>, args: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of mirrors(schema) ?? []) {
    const v = m.path.reduce<unknown>((at, k) => (isRecord(at) ? at[k] : undefined), args)
    if (typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isSafeInteger(v))) out[`mcp-param-${m.header.toLowerCase()}`] = headerValue(String(v))
  }
  return out
}

const listed = z.object({ tools: z.array(z.object({ name: z.string(), description: z.string().nullish(), inputSchema: z.record(z.string(), z.unknown()).nullish(), outputSchema: z.record(z.string(), z.unknown()).nullish() })), nextCursor: z.string().nullish() })
type Ask = (method: string, params: Record<string, unknown>, headers?: Record<string, string>) => Promise<Answer>

async function allTools(first: Answer | null, ask: Ask, most: number): Promise<ServerTool[]> {
  const all: ServerTool[] = []
  let answer = first ?? (await ask('tools/list', {}))
  for (let page = 0; ; page++) {
    const r = listed.safeParse(answer.result)
    if (!r.success) throw new NotDoneError('tool-not-answering')
    all.push(...r.data.tools.map((t) => ({ name: t.name, description: t.description || t.name, inputSchema: t.inputSchema ?? { type: 'object' }, outputSchema: t.outputSchema ?? null })))
    if (!r.data.nextCursor || all.length > most || page + 1 >= MAX_PAGES) return all.filter((t) => mirrors(t.inputSchema) !== null)
    answer = await ask('tools/list', { cursor: r.data.nextCursor })
  }
}

const called = z.object({ resultType: z.string().optional(), content: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional(), structuredContent: z.unknown().optional(), isError: z.boolean().optional() })
const wants = z.object({
  inputRequests: z.record(z.string().max(100), z.object({ method: z.string(), params: z.object({ mode: z.string().optional(), message: z.string().max(4000), requestedSchema: z.record(z.string(), z.unknown()).optional() }) })).optional(),
  requestState: z.string().optional(),
})

function resultOf(m: Answer): string {
  // The server did not take the request, so nothing ran. Any other fault may have come halfway.
  if (m.error) throw new ToolSaid([-32600, -32601, -32602, ...NEW_FAULTS].includes(m.error.code ?? 0) ? 'no' : 'not-sure', m.error.message ?? 'no reason given')
  const r = called.safeParse(m.result)
  if (!r.success) throw new Error('tool-error')
  if (r.data.resultType === 'input_required') throw asksFirst(m.result)
  const text = (r.data.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('\n') || JSON.stringify(r.data.structuredContent ?? null)
  if (r.data.isError) throw new ToolSaid('not-sure', text)
  return text
}

/** The server stopped to ask. Asking is not doing, so the same call may be made again with the answers. */
function asksFirst(result: unknown): Error {
  const w = wants.safeParse(result)
  if (!w.success || (w.data.requestState?.length ?? 0) > MAX_STATE) return new ToolSaid('no', 'It asks for something in a form Forge does not know.')
  const rows = Object.entries(w.data.inputRequests ?? {})
  if (rows.length === 0 || rows.length > 5 || rows.some(([, q]) => q.method !== 'elicitation/create' || (q.params.mode ?? 'form') !== 'form')) return new ToolSaid('no', 'It asks for something Forge does not give to tools.')
  const asks = Object.fromEntries(rows.map(([k, q]) => [k, { message: q.params.message, schema: q.params.requestedSchema ?? { type: 'object' } }]))
  const secret = rows.some(([, q]) => Object.entries(isRecord(q.params.requestedSchema?.properties) ? q.params.requestedSchema.properties : {}).some(([k, v]) => fieldKind({ type: 'text', name: k, label: isRecord(v) ? `${String(v.title ?? '')} ${String(v.description ?? '')}` : '' }) === 'secret'))
  if (secret) return new ToolSaid('no', 'It asks for a password, code or card number. Forge never passes those on.')
  return new ToolSaid('no', `It asks first:\n${rows.map(([k, q]) => `${k}: ${q.params.message}\nform: ${JSON.stringify(q.params.requestedSchema ?? {})}`).join('\n')}`, { asks, state: w.data.requestState ?? null } satisfies Asked)
}

function newWay(post: Post, first: Answer, start: number, most: number): McpTalk {
  let n = start
  let waiting: Answer | null = first
  const ask: Ask = async (method, params, headers = {}) => {
    const id = ++n
    const res = await post(JSON.stringify({ jsonrpc: '2.0', id, method, params: { ...params, _meta: META } }), { 'mcp-protocol-version': NEW, 'mcp-method': method, ...headers })
    const m = readAnswer(res, id, res.status !== 200)
    if (res.status === 200) { if (m) return m; throw new Error('no-answer') }
    if (turnedAway(res.status)) { if (m?.error?.message && ![401, 403, 429].includes(res.status)) throw new ToolSaid('no', m.error.message); throw doorFault(res.status) }
    throw new Error(`answered-${res.status}`)
  }
  return {
    way: 'new',
    list: async () => { const f = waiting; waiting = null; return allTools(f, (m, p, h) => ask(m, p, h).catch((e: unknown) => { throw quiet(e) }), most) },
    call: async (tool, args, given) => resultOf(await ask('tools/call', {
      name: tool.name, arguments: args,
      ...(given ? { inputResponses: Object.fromEntries(Object.keys(given.asked.asks).map((k) => [k, given.answers[k] ? { action: 'accept', content: given.answers[k] } : { action: 'decline' }])), ...(given.asked.state === null ? {} : { requestState: given.asked.state }) } : {}),
    }, { 'mcp-name': headerValue(tool.name), ...mirrored(tool.schema, args) })),
  }
}

async function oldWay(post: Post, most: number): Promise<McpTalk> {
  let extra: Record<string, string> = {}
  let n = 0
  const ask: Ask = async (method, params) => {
    const id = ++n
    const res = await post(JSON.stringify({ jsonrpc: '2.0', id, method, params }), extra)
    if (turnedAway(res.status)) throw doorFault(res.status)
    if (res.status !== 200) throw new Error(`answered-${res.status}`)
    const s = res.headers['mcp-session-id']
    if (s && /^[\x21-\x7e]{1,200}$/.test(s)) extra = { ...extra, 'mcp-session-id': s }
    const m = readAnswer(res, id)
    if (!m) throw new Error('no-answer')
    return m
  }
  const calm: Ask = (m, p) => ask(m, p).catch((e: unknown) => { throw quiet(e) })
  const hello = await calm('initialize', { protocolVersion: OLD, capabilities: {}, clientInfo: WHO })
  if (!isRecord(hello.result)) throw new NotDoneError('tool-not-answering')
  const v = hello.result.protocolVersion
  extra = { ...extra, 'mcp-protocol-version': typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) ? v : OLD }
  await post(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }), extra).catch(() => { throw new NotDoneError('tool-not-answering') })
  return { way: 'old', list: () => allTools(null, calm, most), call: async (tool, args) => resultOf(await ask('tools/call', { name: tool.name, arguments: args })) }
}

/** `known`: the way that worked before. If it no longer works, the other is tried. */
export async function openServer(post: Post, known: Way | null, most: number): Promise<McpTalk> {
  if (known === 'old') {
    try { return await oldWay(post, most) } catch (e) { if (e instanceof NotDoneError && e.message === 'key-refused') throw e }
  }
  const id = 1
  let res: OutboundResponse
  try {
    res = await post(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/list', params: { _meta: META } }), { 'mcp-protocol-version': NEW, 'mcp-method': 'tools/list' })
  } catch (e) { throw quiet(e) }
  if ([401, 403, 429].includes(res.status)) throw doorFault(res.status)
  const m = readAnswer(res, id, res.status !== 200)
  const code = m?.error?.code
  if (code === -32022) {
    const other = isRecord(m?.error?.data) && Array.isArray(m.error.data.supported) ? m.error.data.supported : []
    if (!other.some((v) => typeof v === 'string' && v < NEW)) throw new NotDoneError('tool-speaks-another-version')
  } else if (code !== undefined && (NEW_FAULTS.includes(code) || (code === -32601 && res.status === 404))) throw new NotDoneError('tool-not-answering')
  else if (res.status === 200 && isRecord(m?.result) && m.result.resultType !== undefined) return newWay(post, m, id, most)
  if (known === 'old') throw new NotDoneError('tool-not-answering')
  return oldWay(post, most)
}
