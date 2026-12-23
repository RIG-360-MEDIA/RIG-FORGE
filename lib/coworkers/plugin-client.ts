/** Talks to the added tools. Only the worker uses this, always through the checked way out: public, secure addresses only. */
import { cleanActions, type TextNote } from './added-text'
import { openServer, type Given, type McpTalk, type Way } from './mcp'
import { OutboundError, type OutboundRequest, type OutboundResponse } from './outbound'
import { ACTION_NAME, argsOf, keyOf, MAX_ACTIONS, type Plugin, type PluginAction } from './plugins'
import { onlyThese } from './ready-made'
import { shortSchema } from './repair'
import { NotDoneError, ToolSaid } from './tools'

export type PluginFetcher = (address: string, req?: OutboundRequest) => Promise<OutboundResponse>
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

/** The way of speaking that worked with each server, so it is not tried out again before every call. Forgotten at a restart. */
const ways = new Map<string, Way>()
async function open(p: Plugin, fetcher: PluginFetcher, signal?: AbortSignal): Promise<McpTalk> {
  const base = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headersFor(p) }
  const talk = await openServer((body, headers) => send(fetcher, p.address, { method: 'POST', headers: { ...base, ...headers }, body, signal }), ways.get(p.address) ?? null, MAX_ACTIONS)
  if (ways.size > 1000) ways.clear()
  ways.set(p.address, talk.way)
  return talk
}

/** `notes`: what was taken out of the texts or left out, for the admin. */
export interface Offered { actions: PluginAction[]; notes: TextNote[] }
async function actionsOf(talk: McpTalk): Promise<Offered> {
  // What the server claims about its own safety is not used: the admin decides, and everything starts as "send".
  const all = cleanActions((await talk.list())
    .map((t): PluginAction => ({ name: t.name, describe: t.description, schema: t.inputSchema, ...(t.outputSchema ? { gives: shortSchema(t.outputSchema) } : {}), risk: 'S', on: false })))
  const bad = (a: PluginAction): TextNote['what'] | null => (!ACTION_NAME.test(a.name) ? 'name-not-usable' : argsOf(a.schema) === null ? 'form-not-usable' : null)
  return {
    actions: all.actions.filter((a) => bad(a) === null).slice(0, MAX_ACTIONS).map((a) => ({ ...a, describe: a.describe.slice(0, 1000) || a.name, ...(a.gives === undefined ? {} : { gives: a.gives.slice(0, 300) }) })),
    notes: [...all.actions.flatMap((a) => { const what = bad(a); return what ? [{ action: a.name.slice(0, 80), what }] : [] }), ...all.notes].slice(0, MAX_ACTIONS),
  }
}

/** What a tool server offers now. */
export async function describePlugin(p: Plugin, fetcher: PluginFetcher): Promise<Offered> {
  return actionsOf(await open(p, fetcher))
}

export interface CallOptions { fetcher: PluginFetcher; signal: AbortSignal; idempotencyKey: string; /** Told what the server offers now; throws when it is not what was accepted. */ check: (now: Offered) => Promise<void>; /** What the server asked for last time, and the person's answers. */ given?: Given }
export async function callPlugin(p: Plugin, a: PluginAction, args: Record<string, unknown>, o: CallOptions): Promise<string> {
  if (p.kind === 'mcp') {
    const talk = await open(p, o.fetcher, o.signal)
    await o.check(await actionsOf(talk).catch((e: unknown) => { throw e instanceof NotDoneError ? e : new NotDoneError('tool-not-answering') }))
    try {
      return hide(p, await talk.call(a, args, o.given))
    } catch (e) {
      throw e instanceof ToolSaid ? new ToolSaid(e.happened, hide(p, e.said), e.keep) : e
    }
  }
  const { address, left } = fill(p, a, args)
  const u = new URL(address)
  const read = a.method === 'GET' || a.method === 'DELETE'
  if (read) for (const [k, v] of Object.entries(left)) u.searchParams.set(k, typeof v === 'string' ? v : JSON.stringify(v))
  const res = await send(o.fetcher, u.href, { method: a.method, signal: o.signal, headers: { accept: a.accept ?? 'application/json, text/*', 'idempotency-key': o.idempotencyKey, ...(read ? {} : { 'content-type': 'application/json' }), ...headersFor(p) }, body: read ? undefined : JSON.stringify(left) })
  if (res.status >= 200 && res.status < 300) return hide(p, a.keep ? onlyThese(res.body.toString('utf8'), a.keep) : res.body.toString('utf8'))
  if (res.status === 401 || res.status === 403) throw new NotDoneError('key-refused')
  const said = hide(p, res.body.toString('utf8')).trim()
  // An error page made for people says nothing useful to a coworker.
  if (said !== '' && res.status !== 429 && !/html/i.test(res.headers['content-type'] ?? '')) throw new ToolSaid(turnedAway(res.status) ? 'no' : 'not-sure', `(${res.status}) ${said}`)
  if (turnedAway(res.status)) throw new NotDoneError(`answered-${res.status}`)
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
