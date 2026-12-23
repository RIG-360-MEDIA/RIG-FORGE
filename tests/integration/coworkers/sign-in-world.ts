// A pretend tool server that wants a sign-in, and a pretend sign-in server that follows the standard. Each part can be made
// to misbehave on purpose.
import { createHash, randomBytes } from 'node:crypto'

import { answer, toolServer, type ConnectWorld, type Reply, type Seen, type ToolServer } from './connect-world'

export const TOOLS = 'https://tools.example/mcp'
export const LOGIN = 'https://login.example'
export const FORGE = 'https://forge.example'
interface Grant { client: string; redirect: string; challenge: string; resource: string; scope: string }
export interface Login {
  /** What it says about itself; a test may change it. */
  about: Record<string, unknown>; resource: Record<string, unknown>; challenge: string | null
  clients: Map<string, { secret: string | null; redirect: string[]; from: 'asked' | 'known' }>; codes: Map<string, Grant>; refresh: Map<string, Grant>; access: Map<string, Grant & { until: number }>
  /** Every request for a key, as it came. */
  asked: Array<Record<string, string> & { auth: string }>; revoked: string[]; registered: unknown[]
  lastsMs: number; rotates: boolean; /** Changes the answer with the keys. */ twist: (t: Record<string, unknown>) => unknown; down: boolean; needs: string | null; wait: Promise<void> | null
}
export interface Back { state: string | null; code: string | null; iss: string | null; error: string | null; description: string | null }

export function signInService(w: ConnectWorld, o: { tools?: Partial<ToolServer>; iss?: boolean } = {}) {
  const l: Login = {
    about: { issuer: LOGIN, authorization_endpoint: `${LOGIN}/authorize?tenant=7`, token_endpoint: `${LOGIN}/token`, registration_endpoint: `${LOGIN}/register`, revocation_endpoint: `${LOGIN}/revoke`, code_challenge_methods_supported: ['S256'], scopes_supported: ['rates', 'orders', 'offline_access'], token_endpoint_auth_methods_supported: ['client_secret_basic', 'none'], ...(o.iss === false ? {} : { authorization_response_iss_parameter_supported: true }) },
    resource: { resource: TOOLS, authorization_servers: [LOGIN], scopes_supported: ['rates'] }, challenge: 'Bearer resource_metadata="https://tools.example/.well-known/oauth-protected-resource/mcp", scope="rates"',
    clients: new Map(), codes: new Map(), refresh: new Map(), access: new Map(), asked: [], revoked: [], registered: [], lastsMs: 3_600_000, rotates: true, twist: (t) => t, down: false, needs: null, wait: null,
  }
  const inner = toolServer(o.tools)
  const no = (extra = ''): ReturnType<typeof answer> => answer(401, 'sign in', l.challenge ? { 'www-authenticate': l.challenge + extra } : {})
  const tools: Reply = (s) => {
    if (s.path.startsWith('/.well-known/oauth-protected-resource')) return s.path.endsWith('/mcp') ? answer(200, l.resource) : answer(404, 'x')
    const token = /^Bearer (.+)$/.exec(s.headers.authorization ?? '')?.[1] ?? ''
    const g = l.access.get(token)
    if (!g || g.until <= w.now() || g.resource !== TOOLS) return no()
    if (l.needs && !g.scope.split(' ').includes(l.needs)) return answer(403, 'more', { 'www-authenticate': `Bearer error="insufficient_scope", scope="${l.needs}"` })
    return inner.reply(s)
  }
  const give = (g: Grant): ReturnType<typeof answer> => {
    const [access, refresh] = [`at-${randomBytes(12).toString('hex')}`, `rt-${randomBytes(12).toString('hex')}`]
    l.access.set(access, { ...g, until: w.now() + l.lastsMs })
    l.refresh.set(refresh, g)
    return answer(200, l.twist({ access_token: access, token_type: 'Bearer', expires_in: l.lastsMs / 1000, refresh_token: refresh, scope: g.scope }))
  }
  const login: Reply = async (s: Seen) => {
    if (l.down) return answer(503, 'x')
    if (s.method === 'GET') return s.path === '/.well-known/oauth-authorization-server' ? answer(200, l.about) : answer(404, 'x')
    if (s.path === '/register') { const r = JSON.parse(s.body) as { redirect_uris: string[] }; l.registered.push(r); const id = `c-${l.registered.length}`; l.clients.set(id, { secret: null, redirect: r.redirect_uris, from: 'asked' }); return answer(201, { client_id: id, token_endpoint_auth_method: 'none' }) }
    const f = Object.fromEntries(new URLSearchParams(s.body))
    const basic = /^Basic (.+)$/.exec(s.headers.authorization ?? '')?.[1]
    const [id, secret] = basic ? Buffer.from(basic, 'base64').toString().split(':').map(decodeURIComponent) : [f.client_id, null]
    const c = l.clients.get(id ?? '')
    if (!c || (c.secret !== null && c.secret !== secret)) return answer(401, { error: 'invalid_client' })
    if (s.path === '/revoke') { l.revoked.push(f.token!); l.refresh.delete(f.token!); l.access.delete(f.token!); return answer(200, '') }
    l.asked.push({ ...f, auth: basic ? 'basic' : 'none' })
    if (l.wait) await l.wait
    if (f.grant_type === 'authorization_code') {
      const g = l.codes.get(f.code ?? '')
      l.codes.delete(f.code ?? '')
      return g && g.client === id && g.redirect === f.redirect_uri && g.resource === f.resource && g.challenge === createHash('sha256').update(f.code_verifier ?? '').digest('base64url') ? give(g) : answer(400, { error: 'invalid_grant' })
    }
    const g = l.refresh.get(f.refresh_token ?? '')
    if (!g || g.resource !== f.resource) return answer(400, { error: 'invalid_grant', error_description: 'used twice' })
    if (l.rotates) l.refresh.delete(f.refresh_token!)
    return give(g)
  }
  w.out.hosts.set('tools.example', tools)
  w.out.hosts.set('login.example', login)
  /** The person signs in at the other side and is sent back with this. */
  const approve = (address: string): Back => {
    const p = new URL(address).searchParams
    const c = l.clients.get(p.get('client_id') ?? '') ?? (p.get('client_id')?.startsWith('https://') ? { redirect: [p.get('redirect_uri')!] } : null)
    if (!c?.redirect.includes(p.get('redirect_uri') ?? '') || p.get('response_type') !== 'code' || p.get('code_challenge_method') !== 'S256') throw new Error('the sign-in server would show a fault')
    if (p.get('client_id')!.startsWith('https://')) l.clients.set(p.get('client_id')!, { secret: null, redirect: c.redirect, from: 'known' })
    const code = `code-${randomBytes(8).toString('hex')}`
    l.codes.set(code, { client: p.get('client_id')!, redirect: p.get('redirect_uri')!, challenge: p.get('code_challenge')!, resource: p.get('resource')!, scope: p.get('scope') ?? '' })
    return { state: p.get('state'), code, iss: o.iss === false ? null : LOGIN, error: null, description: null }
  }
  return { l, tools: inner.server, approve }
}
export type SignInService = ReturnType<typeof signInService>
