/**
 * The rules of signing in to a tool server (open MCP standard of 2026-07-28, OAuth 2.1). This file only reads and checks
 * what servers say; nothing goes out from here. What does not fit is refused, never repaired.
 */
import { z } from 'zod'

import { hasHidden } from './added-text'

export type SignInWhy =
  | 'no-sign-in' | 'sign-in-other-place' | 'sign-in-not-safe' | 'sign-in-needs-number' | 'sign-in-not-answering' | 'sign-in-refused'
  | 'sign-in-wrong-answer' | 'sign-in-too-late' | 'key-for-another' | 'sign-in-broken-off' | 'begun-again' | 'signed-out' | 'connect-again'
export class SignInFault extends Error {
  /** `said`: the server's own words, for the admin only. */
  constructor(readonly why: SignInWhy, readonly said: string | null = null) { super(why) }
}

export const SIGN_IN_WORDS: Readonly<Record<SignInWhy, string>> = {
  'no-sign-in': 'This service offers no sign-in that Forge knows. Enter a key instead.',
  'sign-in-other-place': 'The service names another address than its own for the sign-in. Forge stopped, to be safe.',
  'sign-in-not-safe': 'Its sign-in lacks a protection Forge needs. Enter a key instead, or ask the service.',
  'sign-in-needs-number': 'The service must know Forge first. Register Forge there, with the return address shown here, and enter the number it gives (client ID).',
  'sign-in-not-answering': 'The sign-in did not answer. Try again later.',
  'sign-in-refused': 'The service did not agree to the sign-in.',
  'sign-in-wrong-answer': 'The answer did not belong to this sign-in, so nothing was taken over. Begin again.',
  'sign-in-too-late': 'The sign-in took too long. Begin again.',
  'key-for-another': 'It gave a key that is meant for another service. Forge did not use it.',
  'sign-in-broken-off': 'The sign-in was cut off. Begin again.',
  'begun-again': 'A new sign-in was begun.',
  'signed-out': 'Signed out.',
  'connect-again': 'The sign-in has ended. Please sign in again.',
}

const web = z.string().max(2000)
const words = z.array(z.string().max(300)).max(500)
export const resourceShape = z.object({ resource: web, authorization_servers: z.array(web).min(1).max(20), scopes_supported: words.nullish() })
export const serverShape = z.object({
  issuer: web, authorization_endpoint: web, token_endpoint: web, registration_endpoint: web.nullish(), revocation_endpoint: web.nullish(), scopes_supported: words.nullish(),
  code_challenge_methods_supported: words.nullish(), token_endpoint_auth_methods_supported: words.nullish(),
  authorization_response_iss_parameter_supported: z.boolean().nullish(), client_id_metadata_document_supported: z.boolean().nullish(),
})
export type SignInServer = z.infer<typeof serverShape>
/** Goes into a header, so nothing but plain letters. */
const key = z.string().min(1).max(16_000).regex(/^[\x21-\x7e]+$/)
export const tokenShape = z.object({ access_token: key, token_type: z.string(), expires_in: z.coerce.number().positive().max(315_360_000).nullish(), refresh_token: key.nullish(), scope: z.string().max(4000).nullish() })
export type Tokens = z.infer<typeof tokenShape>
export const errorShape = z.object({ error: z.string().max(200), error_description: z.string().nullish() })
export const clientShape = z.object({ client_id: key, client_secret: key.nullish(), token_endpoint_auth_method: z.string().max(50).nullish() })

/** An address a key or a person may go to: secure, with no sign-in details and no tail in it. */
export function safeAddress(raw: string): URL | null {
  if (hasHidden(raw) || !URL.canParse(raw)) return null
  const u = new URL(raw)
  return u.protocol === 'https:' && u.username === '' && u.password === '' && u.hash === '' && u.hostname !== '' ? u : null
}

/** What stands in "WWW-Authenticate: Bearer ..." when a server turns a call away. */
export interface Challenge { metadata: string | null; scope: string | null; error: string | null }
export function challengeOf(header: string | null | undefined): Challenge {
  const h = (header ?? '').slice(0, 8000)
  const param = (name: string): string | null => {
    const m = new RegExp(`(?:^|[\\s,])${name}\\s*=\\s*(?:"((?:[^"\\\\]|\\\\.){0,3000})"|([^\\s,"]{1,3000}))`, 'i').exec(h)
    return m ? (m[1]?.replace(/\\(.)/g, '$1') ?? m[2] ?? null) : null
  }
  return /(^|[\s,])bearer\b/i.test(h) ? { metadata: param('resource_metadata'), scope: param('scope'), error: param('error') } : { metadata: null, scope: null, error: null }
}

/** The name of the tool server in all requests: no tail, no needless last stroke. */
export function resourceOf(address: string): string {
  const u = new URL(address)
  u.hash = ''
  return u.pathname === '/' && u.search === '' ? u.origin : u.href
}

/** Where the tool server says who does its sign-in. It may only name a place of its own. */
export function resourcePlaces(address: string, hint: string | null): string[] {
  const u = new URL(address)
  if (hint !== null) {
    if (safeAddress(hint)?.origin !== u.origin) throw new SignInFault('sign-in-other-place')
    return [hint]
  }
  const path = u.pathname.replace(/\/$/, '')
  return [...new Set([`${u.origin}/.well-known/oauth-protected-resource${path}`, `${u.origin}/.well-known/oauth-protected-resource`])]
}

/** The document must speak of this very server: the same place, and this address or one above it. */
export function forThisServer(address: string, resource: string): boolean {
  const [u, r] = [new URL(address), safeAddress(resource)]
  if (!r || r.origin !== u.origin) return false
  const above = r.pathname.replace(/\/$/, '')
  return u.pathname === above || u.pathname.startsWith(`${above}/`)
}

export function issuerPlaces(issuer: string): string[] {
  const u = safeAddress(issuer)
  if (!u || u.search !== '') throw new SignInFault('sign-in-not-safe')
  const path = u.pathname.replace(/\/$/, '')
  return path === '' ? [`${u.origin}/.well-known/oauth-authorization-server`, `${u.origin}/.well-known/openid-configuration`]
    : [`${u.origin}/.well-known/oauth-authorization-server${path}`, `${u.origin}/.well-known/openid-configuration${path}`, `${u.origin}${path}/.well-known/openid-configuration`]
}

/** It must be the server that was named, letter for letter, and be able to tell that the one who began is the one who comes back. */
export function checkServer(raw: unknown, issuer: string): SignInServer {
  const r = serverShape.safeParse(raw)
  if (!r.success) throw new SignInFault('sign-in-not-answering')
  if (r.data.issuer !== issuer) throw new SignInFault('sign-in-other-place')
  const all = [r.data.authorization_endpoint, r.data.token_endpoint, r.data.registration_endpoint, r.data.revocation_endpoint]
  if (!r.data.code_challenge_methods_supported?.includes('S256') || all.some((a) => a != null && !safeAddress(a))) throw new SignInFault('sign-in-not-safe')
  return r.data
}

const parts = (s: string | null | undefined): string[] => (s ?? '').split(/\s+/).filter((x) => x !== '')
/** What the server asked for just now, else all it knows. Rights it asked for earlier stay in, so they are not lost. */
export function scopeFor(o: { asked: string | null; known: readonly string[] | null | undefined; before: ReadonlyArray<string | null>; server: SignInServer }): string | null {
  const now = parts(o.asked).length > 0 ? parts(o.asked) : [...(o.known ?? [])]
  const all = [...new Set([...now, ...o.before.flatMap(parts)])]
  const longer = all.length > 0 && o.server.scopes_supported?.includes('offline_access') ? [...new Set([...all, 'offline_access'])] : all
  return longer.length > 0 ? longer.join(' ').slice(0, 4000) : null
}

export function signInAddress(o: { server: SignInServer; clientId: string; redirectUri: string; scope: string | null; state: string; challenge: string; resource: string }): string {
  const u = new URL(o.server.authorization_endpoint)
  const own = { response_type: 'code', client_id: o.clientId, redirect_uri: o.redirectUri, state: o.state, code_challenge: o.challenge, code_challenge_method: 'S256', resource: o.resource, ...(o.scope ? { scope: o.scope } : {}) }
  for (const [k, v] of Object.entries(own)) u.searchParams.set(k, v)
  return u.href
}

/** How Forge proves itself when it fetches a key. A server that names no way takes the first one. */
export type ClientAuth = 'client_secret_basic' | 'client_secret_post' | 'none'
export function authFor(secret: string | null, wanted: string | null | undefined, server: SignInServer): ClientAuth {
  if (!secret) return 'none'
  const can = server.token_endpoint_auth_methods_supported ?? ['client_secret_basic']
  if (wanted === 'client_secret_post' || wanted === 'client_secret_basic') return wanted
  return can.includes('client_secret_basic') || !can.includes('client_secret_post') ? 'client_secret_basic' : 'client_secret_post'
}

/** Some keys say who they are for. One that names only other places would open a door there, so it is never sent here. */
export function madeForAnother(token: string, address: string): boolean {
  const p = token.split('.')
  if (p.length !== 3) return false
  let said: unknown
  try { said = JSON.parse(Buffer.from(p[1]!, 'base64url').toString('utf8')) } catch { return false }
  const aud = said !== null && typeof said === 'object' ? (said as { aud?: unknown }).aud : undefined
  const places = (Array.isArray(aud) ? aud : [aud]).filter((a): a is string => typeof a === 'string' && /^https?:\/\//i.test(a) && URL.canParse(a))
  return places.length > 0 && !places.some((a) => new URL(a).host === new URL(address).host)
}

export const RETURN_PATH = '/api/coworkers/tools/signed-in'
export const CLIENT_PATH = '/api/coworkers/tools/client'
export const FORGE_NAME = 'RIG Forge'
/** What a sign-in server may read about Forge, at the address that is also Forge's number there. */
export const clientDocument = (origin: string): Record<string, unknown> => ({
  client_id: `${origin}${CLIENT_PATH}`, client_name: FORGE_NAME, client_uri: origin, redirect_uris: [`${origin}${RETURN_PATH}`],
  grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none', application_type: 'web',
})
