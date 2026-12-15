/**
 * Reading the answer routes' NDJSON streams, and the transports that send one
 * user turn to a route (plan ST0.07.02, ST0.07.03). Shared by H-CHAT
 * (chat-run.ts), H-MON (mon-run.ts) and the chain runner (chain-run.ts).
 *
 *   chat route  POST /api/assistant/message  { conversationId?, content }
 *               frames: start, text, done { provider, model, toolsUsed }, error
 *               a clarifying question is done.provider "rule", model "clarify"
 *   Bylaws tab  POST /api/nas/bylaws/answer  { query, state? }
 *               frames: matches, notfound, status, text, sources, done, error
 */

export type TurnKind = 'clarify' | 'answer' | 'not-found' | 'state-not-indexed' | 'unavailable' | 'error'
export type RouteTaken = 'bylaws' | 'nas' | 'not-bylaws' | 'bylaws-tab' | 'unknown'

export interface TurnResult {
  status: number
  conversationId: string | null
  text: string
  kind: TurnKind
  route: RouteTaken
  provider: string | null
  model: string | null
  /** Trace reference (the query-log id the route returns), never a body. */
  trace: { queryLogId: string | null }
  /** Slot state the route kept, when the transport can read it (composition scoring). */
  slots?: Record<string, string>
  /** X-Forge-Eval-Rejected, when the route refused an eval signature. */
  evalRejected?: string | null
}

export interface TurnInput {
  conversationId: string | null
  text: string
  dropdown?: { state?: string }
}

export interface ChatTransport {
  send(input: TurnInput): Promise<TurnResult>
}

type Frame = Record<string, unknown> & { type?: string }

function framesOf(ndjson: string): Frame[] {
  const out: Frame[] = []
  for (const line of ndjson.split(/\r?\n/)) {
    if (!line.trim()) continue
    try { out.push(JSON.parse(line) as Frame) } catch { out.push({ type: 'unparsable' }) }
  }
  return out
}

const str = (v: unknown) => (typeof v === 'string' && v ? v : null)

/** One chat-route response as a turn result. */
export function parseChatStream(status: number, body: string): TurnResult {
  const base: TurnResult = { status, conversationId: null, text: '', kind: 'error', route: 'unknown', provider: null, model: null, trace: { queryLogId: null } }
  if (status !== 200) return base
  const frames = framesOf(body)
  const start = frames.find((f) => f.type === 'start')
  const done = frames.find((f) => f.type === 'done')
  const text = frames.filter((f) => f.type === 'text').map((f) => String(f.delta ?? '')).join('')
  const tools = Array.isArray(done?.toolsUsed) ? (done!.toolsUsed as unknown[]).map(String) : []
  const route: RouteTaken = tools.includes('bylaws_search') ? 'bylaws' : tools.includes('nas_semantic_search') ? 'nas' : done ? 'not-bylaws' : 'unknown'
  const provider = str(done?.provider), model = str(done?.model)
  let kind: TurnKind = 'answer'
  if (!done || frames.some((f) => f.type === 'error' || f.type === 'unparsable')) kind = 'error'
  else if (provider === 'rule' && model === 'clarify') kind = 'clarify'
  else if (provider === 'rule' && model === 'state-not-indexed') kind = 'state-not-indexed'
  else if (model === 'search-unavailable') kind = 'unavailable'
  return { ...base, conversationId: str(start?.conversationId), text, kind, route, provider, model, trace: { queryLogId: str(done?.queryLogId) } }
}

/** One Bylaws-tab response as a turn result. */
export function parseTabStream(status: number, body: string): TurnResult {
  const base: TurnResult = { status, conversationId: null, text: '', kind: 'error', route: 'bylaws-tab', provider: null, model: null, trace: { queryLogId: null } }
  if (status !== 200) return { ...base, kind: status === 503 ? 'unavailable' : 'error' }
  const frames = framesOf(body)
  const done = frames.find((f) => f.type === 'done')
  const text = frames.filter((f) => f.type === 'text').map((f) => String(f.delta ?? '')).join('')
  let kind: TurnKind = 'answer'
  if (!done || frames.some((f) => f.type === 'error' || f.type === 'unparsable')) kind = 'error'
  else if (frames.some((f) => f.type === 'notfound') && !text.trim()) kind = 'not-found'
  return { ...base, text, kind, provider: str(done?.provider), model: str(done?.model), trace: { queryLogId: str(done?.queryLogId) } }
}

export type Poster = (path: string, body: string, headers: Record<string, string>) => Promise<{ status: number; body: string; headers: { get(n: string): string | null } }>
/** Extra headers per request body (the I-10 eval signature). */
export type HeaderSigner = (body: string) => Record<string, string>

/** The chat route through a poster (HTTP, or the route handler in-process). */
export function chatTransport(post: Poster, sign: HeaderSigner = () => ({})): ChatTransport {
  return {
    async send(input) {
      const body = JSON.stringify({ ...(input.conversationId ? { conversationId: input.conversationId } : {}), content: input.text })
      const res = await post('/api/assistant/message', body, { 'Content-Type': 'application/json', ...sign(body) })
      const turn = parseChatStream(res.status, res.body)
      return { ...turn, conversationId: turn.conversationId ?? input.conversationId, evalRejected: res.headers.get('x-forge-eval-rejected') }
    },
  }
}

/** The Bylaws tab route (state from the dropdown, question as typed). */
export function tabTransport(post: Poster, sign: HeaderSigner = () => ({})): ChatTransport {
  return {
    async send(input) {
      const body = JSON.stringify({ query: input.text, ...(input.dropdown?.state ? { state: input.dropdown.state } : {}) })
      const res = await post('/api/nas/bylaws/answer', body, { 'Content-Type': 'application/json', ...sign(body) })
      return { ...parseTabStream(res.status, res.body), evalRejected: res.headers.get('x-forge-eval-rejected') }
    },
  }
}

/** A poster over fetch (production leg, off-production container). The session cookie is never logged. */
export function fetchPoster(fetchImpl: typeof fetch, baseUrl: string, cookie: string): Poster {
  const root = baseUrl.replace(/\/$/, '')
  return async (path, body, headers) => {
    const res = await fetchImpl(`${root}${path}`, { method: 'POST', body, headers: { ...headers, Cookie: cookie } })
    return { status: res.status, body: await res.text(), headers: res.headers }
  }
}

/** A poster that calls a route handler in-process (same code as production). */
export function handlerPoster(handler: (req: Request) => Promise<Response>, cookie: string, origin = 'http://localhost'): Poster {
  return async (path, body, headers) => {
    const res = await handler(new Request(`${origin}${path}`, { method: 'POST', body, headers: { ...headers, Cookie: cookie } }))
    return { status: res.status, body: await res.text(), headers: res.headers }
  }
}
