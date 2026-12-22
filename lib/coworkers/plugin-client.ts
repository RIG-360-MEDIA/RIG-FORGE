/** Talks to the added tools. Only the worker uses this, always through the checked way out: public, secure addresses only. */
import { z } from 'zod'

import { OutboundError, type OutboundRequest, type OutboundResponse } from './outbound'
import { ACTION_NAME, argsOf, keyOf, MAX_ACTIONS, type Plugin, type PluginAction } from './plugins'
import { NotDoneError } from './tools'

export type PluginFetcher = (address: string, req?: OutboundRequest) => Promise<OutboundResponse>
const PROTOCOL = '2025-06-18'
const MAX_TEXT = 60_000

const headersFor = (p: Plugin): Record<string, string> => {
  const key = keyOf(p)
  if (p.secret && !key) throw new NotDoneError('key-cannot-be-opened')
  return key ? { [p.secretHeader]: p.secretHeader === 'authorization' && !/^\w+ /.test(key) ? `Bearer ${key}` : key } : {}
}
/** The key can come back in an answer, on purpose or in an error page. It must never reach the model or the page. */
const hide = (p: Plugin, text: string): string => { const k = keyOf(p); return (k ? text.split(k).join('(key)') : text).slice(0, MAX_TEXT) }

/** Sure that nothing happened: it never got there, or was turned away at the door. */
const never = (e: unknown): boolean => e instanceof OutboundError && ['bad-address', 'not-secure', 'inside-address', 'not-found'].includes(e.why)
const turnedAway = (status: number): boolean => [400, 401, 403, 404, 405, 406, 415, 422, 429].includes(status)

async function send(fetcher: PluginFetcher, address: string, req: OutboundRequest): Promise<OutboundResponse> {
  try {
    return await fetcher(address, { httpsOnly: true, maxRedirects: 0, timeoutMs: 60_000, maxBytes: 2 * 1024 * 1024, ...req })
  } catch (e) {
    if (never(e)) throw new NotDoneError((e as OutboundError).why)
    throw e
  }
}

const reply = z.object({ id: z.unknown(), result: z.unknown().optional(), error: z.object({ code: z.number(), message: z.string() }).partial().optional() })
/** The answer comes as one message, or as a short stream of messages. */
function readReply(res: OutboundResponse, id: number): z.infer<typeof reply> {
  const text = res.body.toString('utf8')
  const parts = /text\/event-stream/i.test(res.headers['content-type'] ?? '')
    ? text.split(/\r?\n\r?\n/).map((e) => e.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n')).filter((d) => d !== '')
    : [text]
  for (const part of parts) {
    try {
      const m = reply.safeParse(JSON.parse(part))
      if (m.success && m.data.id === id) return m.data
    } catch { /* another message in the stream */ }
  }
  throw new Error('no-answer')
}

async function session(p: Plugin, fetcher: PluginFetcher, signal?: AbortSignal): Promise<(method: string, params: object) => Promise<z.infer<typeof reply>>> {
  const base = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headersFor(p) }
  let extra: Record<string, string> = {}
  let n = 0
  const ask = async (method: string, params: object): Promise<z.infer<typeof reply>> => {
    const id = ++n
    const res = await send(fetcher, p.address, { method: 'POST', headers: { ...base, ...extra }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }), signal })
    if (turnedAway(res.status)) throw new NotDoneError(res.status === 401 || res.status === 403 ? 'key-refused' : `answered-${res.status}`)
    if (res.status !== 200) throw new Error(`answered-${res.status}`)
    const s = res.headers['mcp-session-id']
    if (s && /^[\x21-\x7e]{1,200}$/.test(s)) extra = { ...extra, 'mcp-session-id': s }
    return readReply(res, id)
  }
  const hello = await ask('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'RIG Forge', version: '1' } }).catch((e: unknown) => { throw e instanceof NotDoneError ? e : new NotDoneError('tool-not-answering') })
  if (!hello.result) throw new NotDoneError('tool-not-answering')
  const v = (hello.result as { protocolVersion?: unknown }).protocolVersion
  extra = { ...extra, 'mcp-protocol-version': typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) ? v : PROTOCOL }
  await send(fetcher, p.address, { method: 'POST', headers: { ...base, ...extra }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }), signal }).catch(() => { throw new NotDoneError('tool-not-answering') })
  return ask
}

const listed = z.object({ tools: z.array(z.object({ name: z.string(), description: z.string().nullish(), inputSchema: z.record(z.string(), z.unknown()).nullish() })), nextCursor: z.string().nullish() })
async function actionsOf(ask: Awaited<ReturnType<typeof session>>): Promise<PluginAction[]> {
  const all: PluginAction[] = []
  let cursor: string | undefined
  for (let page = 0; page < 10; page++) {
    const r = listed.safeParse((await ask('tools/list', cursor ? { cursor } : {})).result)
    if (!r.success) throw new NotDoneError('tool-not-answering')
    // What the server claims about its own safety is not used: the admin decides, and everything starts as "send".
    all.push(...r.data.tools.map((t): PluginAction => ({ name: t.name, describe: (t.description || t.name).slice(0, 1000), schema: t.inputSchema ?? { type: 'object' }, risk: 'S', on: false })))
    cursor = r.data.nextCursor ?? undefined
    if (!cursor || all.length > MAX_ACTIONS) break
  }
  return all.filter((a) => ACTION_NAME.test(a.name) && argsOf(a.schema) !== null).slice(0, MAX_ACTIONS)
}

/** What a tool server offers now. */
export async function describePlugin(p: Plugin, fetcher: PluginFetcher): Promise<PluginAction[]> {
  return actionsOf(await session(p, fetcher))
}

const called = z.object({ content: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional(), structuredContent: z.unknown().optional(), isError: z.boolean().optional() })

export interface CallOptions { fetcher: PluginFetcher; signal: AbortSignal; idempotencyKey: string; /** Told what the server offers now; throws when it is not what was accepted. */ check: (now: PluginAction[]) => Promise<void> }
export async function callPlugin(p: Plugin, a: PluginAction, args: Record<string, unknown>, o: CallOptions): Promise<string> {
  if (p.kind === 'mcp') {
    const ask = await session(p, o.fetcher, o.signal)
    await o.check(await actionsOf(ask).catch((e: unknown) => { throw e instanceof NotDoneError ? e : new NotDoneError('tool-not-answering') }))
    const m = await ask('tools/call', { name: a.name, arguments: args })
    // The server refused to understand it, so nothing ran. Any other failure may have happened halfway.
    if (m.error) throw [-32601, -32602].includes(m.error.code ?? 0) ? new NotDoneError('tool-refused') : new Error('tool-error')
    const r = called.safeParse(m.result)
    if (!r.success) throw new Error('tool-error')
    const text = (r.data.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('\n') || JSON.stringify(r.data.structuredContent ?? null)
    if (r.data.isError) throw new Error('tool-error')
    return hide(p, text)
  }
  const { address, left } = fill(p, a, args)
  const u = new URL(address)
  const read = a.method === 'GET' || a.method === 'DELETE'
  if (read) for (const [k, v] of Object.entries(left)) u.searchParams.set(k, typeof v === 'string' ? v : JSON.stringify(v))
  const res = await send(o.fetcher, u.href, { method: a.method, signal: o.signal, headers: { accept: 'application/json, text/*', 'idempotency-key': o.idempotencyKey, ...(read ? {} : { 'content-type': 'application/json' }), ...headersFor(p) }, body: read ? undefined : JSON.stringify(left) })
  if (res.status >= 200 && res.status < 300) return hide(p, res.body.toString('utf8'))
  if (turnedAway(res.status)) throw new NotDoneError(res.status === 401 || res.status === 403 ? 'key-refused' : `answered-${res.status}`)
  throw new Error(`answered-${res.status}`)
}

/** Puts values into the path. A value can never climb out of its place or change which site is called. */
function fill(p: Plugin, a: PluginAction, args: Record<string, unknown>): { address: string; left: Record<string, unknown> } {
  const left = { ...args }
  const path = (a.path ?? '/').replace(/\{(\w+)\}/g, (_m, k: string) => {
    const v = left[k]
    delete left[k]
    if ((typeof v !== 'string' && typeof v !== 'number') || v === '' || v === '.' || v === '..') throw new NotDoneError(`missing: ${k}`)
    return encodeURIComponent(String(v))
  })
  const base = new URL(p.address)
  const u = new URL(base.pathname.replace(/\/$/, '') + path, base.origin)
  if (u.origin !== base.origin) throw new NotDoneError('bad-address')
  return { address: u.href, left }
}
