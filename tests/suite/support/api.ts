/**
 * Small HTTP client for API specs: log in as a fixture persona, call routes,
 * read the { data, error } envelope.
 */
import { BASE_URL } from './env'
import { SUITE_PASSWORD, emailOf, type Org, type Persona } from './fixtures'

export interface Res<T = any> {
  status: number
  data: T
  error: string | null
  headers: Headers
  text: string
  json: any
}

export type Session = { cookie: string; org: Org; who: Persona | 'custom'; email: string }

export async function call<T = any>(
  session: Session | string | null,
  method: string,
  path: string,
  body?: unknown,
  opts: { raw?: BodyInit; headers?: Record<string, string>; timeoutMs?: number } = {},
): Promise<Res<T>> {
  const cookie = typeof session === 'string' ? session : session?.cookie
  const headers: Record<string, string> = { ...(opts.headers ?? {}) }
  if (cookie) headers.cookie = cookie
  let payload: BodyInit | undefined = opts.raw
  if (payload === undefined && body !== undefined) {
    headers['Content-Type'] = headers['Content-Type'] ?? 'application/json'
    payload = JSON.stringify(body)
  }
  const r = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: payload,
    redirect: 'manual',
    signal: AbortSignal.timeout(opts.timeoutMs ?? 90_000),
  })
  const text = await r.text()
  let json: any = null
  try { json = JSON.parse(text) } catch { /* not JSON */ }
  return { status: r.status, data: json?.data, error: json?.error ?? null, headers: r.headers, text, json }
}

export const cookieFrom = (h: Headers): string =>
  h.getSetCookie().map((c) => c.split(';')[0]).filter((c) => !c.endsWith('=')).join('; ')

export async function loginRaw(email: string, password: string) {
  return call(null, 'POST', '/api/auth/login', { email, password })
}

const cache = new Map<string, Session>()

/** A signed-in session for a fixture persona (cached per worker). */
export async function as(org: Org, who: Persona): Promise<Session> {
  const key = `${org}:${who}`
  const hit = cache.get(key)
  if (hit) return hit
  const email = emailOf(org, who)
  let last: Res | null = null
  for (let i = 0; i < 3; i++) {
    last = await loginRaw(email, SUITE_PASSWORD)
    if (last.status === 200) {
      const s: Session = { cookie: cookieFrom(last.headers), org, who, email }
      cache.set(key, s)
      return s
    }
    if (last.status !== 429 && last.status < 500) break
    await new Promise((r) => setTimeout(r, 1500 * (i + 1)))
  }
  throw new Error(`login failed for ${email}: ${last?.status} ${last?.error}`)
}

/** Forget a cached session (after a test logs it out or changes its password). */
export const forget = (org: Org, who: Persona) => cache.delete(`${org}:${who}`)

export const ids = (rows: Array<{ id: string }> | undefined | null) => new Set((rows ?? []).map((r) => r.id))
