/**
 * An admin signs in to a tool server (worker side): asks the server who does its sign-in, makes the address ready, fetches
 * the key once the admin came back, renews it, and gives it back at the end. Every request goes out by the checked way:
 * public, secure addresses only, no redirects, small answers.
 */
import { createHash, randomBytes } from 'node:crypto'

import { decryptSecret, encryptSecret } from '@/lib/secret-box'
import type { z } from 'zod'

import type { CoworkerDb, Query } from './db'
import { noHidden } from './letters'
import { KeyRefused, NEW } from './mcp'
import {
  authFor, challengeOf, checkServer, clientDocument, clientShape, errorShape, FORGE_NAME, forThisServer, issuerPlaces, madeForAnother, resourceOf, resourcePlaces, resourceShape, scopeFor,
  signInAddress, SignInFault, tokenShape, type Challenge, type ClientAuth, type SignInServer, type Tokens,
} from './oauth'
import type { OutboundRequest, OutboundResponse } from './outbound'
import type { PluginFetcher } from './plugin-client'
import type { Plugin, Plugins } from './plugins'
import { appendRecord, cutText } from './record'
import { endOne, stateHash, type SignInRow } from './sign-in'
import { NotDoneError } from './tools'

const BUSY_MS = 60_000
const MOST_TRIES = 4
/** Renewed this long before it ends, so it does not end in the middle of a call. */
const EARLY_MS = 60_000
const LIMITS = { httpsOnly: true, maxRedirects: 0, timeoutMs: 15_000, maxBytes: 256 * 1024 } as const
/** A call with the key of a connection as it is now. A sign-in that ran out is renewed first. */
export type WithKey = <T>(p: Plugin, call: (p: Plugin) => Promise<T>) => Promise<T>

const lock = (text: string): string => { const l = encryptSecret(text); if (!l) throw new Error('no lock for keys'); return l }
const open = (locked: string | null): string | null => (locked?.startsWith('v1:') ? decryptSecret(locked) : null)
const json = (res: OutboundResponse): unknown => { try { return JSON.parse(res.body.toString('utf8')) } catch { return null } }
const form = (o: Record<string, string>): string => new URLSearchParams(o).toString()

interface Client { clientId: string; clientSecret: string | null; clientAuth: string | null }

export class SignInRunner {
  private readonly now: () => number
  constructor(private readonly cfg: { db: CoworkerDb; fetcher: PluginFetcher; plugins: Plugins; now?: () => number; pauseMs?: number }) { this.now = cfg.now ?? Date.now }
  private at(): string { return new Date(this.now()).toISOString() }

  /** One step of one sign-in, if there is one to do. */
  async runOne(): Promise<boolean> {
    const s = await this.cfg.db.tx((q) => this.claim(q))
    if (!s) return false
    if (s.tries > MOST_TRIES) { await this.giveUp(s); return true }
    try {
      if (s.status === 'asked') await this.prepare(s)
      else if (s.status === 'back') await this.fetchKey(s)
      else await this.giveBack(s)
    } catch (e) {
      if (!(e instanceof SignInFault)) throw e
      await this.cfg.db.tx((q) => endOne(q, s, e.why, e.said, new Date(this.now())))
    }
    return true
  }

  private async claim(q: Query): Promise<SignInRow | null> {
    const [s] = await q<SignInRow>(
      `UPDATE "CoworkerSignIn" SET "tries" = "tries" + 1, "busyUntil" = $2::timestamptz WHERE "id" = (
         SELECT "id" FROM "CoworkerSignIn" WHERE "status" IN ('asked','back','ending') AND ("busyUntil" IS NULL OR "busyUntil" <= $1::timestamptz) ORDER BY "changedAt", "no" LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`,
      this.at(), new Date(this.now() + BUSY_MS).toISOString())
    return s ?? null
  }

  private giveUp(s: SignInRow): Promise<void> {
    return this.cfg.db.tx((q) => endOne(q, s, s.status === 'ending' ? 'signed-out' : 'sign-in-broken-off', null, new Date(this.now())))
  }

  private async out(address: string, req: OutboundRequest = {}): Promise<OutboundResponse> {
    try {
      return await this.cfg.fetcher(address, { ...LIMITS, ...req, headers: { accept: 'application/json', ...req.headers } })
    } catch {
      throw new SignInFault('sign-in-not-answering')
    }
  }

  /** The first of these places that has such a document. A place that sends elsewhere has none. */
  private async document<T>(places: readonly string[], shape: z.ZodType<T>): Promise<T | null> {
    for (const place of places) {
      const res = await this.out(place)
      if (res.status >= 500) throw new SignInFault('sign-in-not-answering')
      const r = res.status === 200 ? shape.safeParse(json(res)) : null
      if (r?.success) return r.data
    }
    return null
  }

  // Making it ready.

  private async prepare(s: SignInRow): Promise<void> {
    const p = await this.plugin(s)
    if (!p) throw new SignInFault('signed-out')
    const asks = await this.knock(p.address)
    const about = await this.document(resourcePlaces(p.address, asks.metadata), resourceShape)
    if (!about) throw new SignInFault('no-sign-in')
    if (!forThisServer(p.address, about.resource)) throw new SignInFault('sign-in-other-place')
    const issuer = about.authorization_servers[0]!
    let raw: unknown = null
    for (const place of issuerPlaces(issuer)) { const res = await this.out(place); if (res.status === 200) { raw = json(res); if (raw) break } }
    if (!raw) throw new SignInFault('sign-in-not-answering')
    const server = checkServer(raw, issuer)
    const before = await this.cfg.db.tx((q) => q<SignInRow>(`SELECT * FROM "CoworkerSignIn" WHERE "organizationId" = $1 AND "pluginId" = $2 AND "status" = 'in' AND "issuer" = $3`, s.organizationId, s.pluginId, issuer))
    const scope = scopeFor({ asked: asks.scope, known: about.scopes_supported, before: before.flatMap((b) => [b.scope, b.wants]), server })
    const client = await this.client(s, server, scope)
    if (!client) {
      // Which server it was is kept: the number the admin types in is for that one only.
      await this.cfg.db.tx((q) => q(`UPDATE "CoworkerSignIn" SET "issuer" = $2 WHERE "id" = $1`, s.id, issuer))
      throw new SignInFault('sign-in-needs-number')
    }
    const [state, verifier] = [randomBytes(32).toString('base64url'), randomBytes(48).toString('base64url')]
    const resource = resourceOf(about.resource)
    const address = signInAddress({ server, clientId: client.clientId, redirectUri: s.redirectUri, scope, state, challenge: createHash('sha256').update(verifier).digest('base64url'), resource })
    await this.cfg.db.tx((q) => q(
      `UPDATE "CoworkerSignIn" SET "status" = 'open', "resource" = $2, "issuer" = $3, "server" = $4::jsonb, "clientId" = $5, "clientSecret" = $6, "clientAuth" = $7, "scope" = $8, "address" = $9, "stateHash" = $10, "verifier" = $11, "busyUntil" = NULL, "changedAt" = $12::timestamptz WHERE "id" = $1 AND "status" = 'asked'`,
      s.id, resource, issuer, JSON.stringify(server), client.clientId, client.clientSecret, authFor(client.clientSecret, client.clientAuth, server), scope, address, stateHash(state), lock(verifier), this.at()))
  }

  /** Asks the tool server something harmless without a key: its "no" says how to sign in. */
  private async knock(address: string): Promise<Challenge> {
    const res = await this.out(address, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': NEW, 'mcp-method': 'tools/list' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) })
    return challengeOf(res.status === 401 ? res.headers['www-authenticate'] : null)
  }

  /** Forge's number at this sign-in server: typed in by the admin, or Forge's own address, or asked for on the spot. */
  private async client(s: SignInRow, server: SignInServer, scope: string | null): Promise<Client | null> {
    const [have] = await this.cfg.db.tx((q) => q<Client>(`SELECT "clientId","clientSecret","clientAuth" FROM "CoworkerSignInClient" WHERE "organizationId" = $1 AND "pluginId" = $2 AND "issuer" = $3 AND "redirectUri" = $4`, s.organizationId, s.pluginId, server.issuer, s.redirectUri))
    if (have) return have
    const origin = new URL(s.redirectUri).origin
    if (server.client_id_metadata_document_supported === true && origin.startsWith('https:')) return { clientId: String(clientDocument(origin).client_id), clientSecret: null, clientAuth: null }
    if (!server.registration_endpoint) return null
    const auth = server.token_endpoint_auth_methods_supported?.includes('none') ? 'none' : 'client_secret_basic'
    const res = await this.out(server.registration_endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: FORGE_NAME, redirect_uris: [s.redirectUri], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: auth, application_type: 'web', ...(scope ? { scope } : {}) }) })
    const r = clientShape.safeParse(json(res))
    if (res.status < 200 || res.status > 299 || !r.success) return null
    const c: Client = { clientId: r.data.client_id, clientSecret: r.data.client_secret ? lock(r.data.client_secret) : null, clientAuth: r.data.token_endpoint_auth_method ?? null }
    await this.cfg.db.tx((q) => q(`INSERT INTO "CoworkerSignInClient" ("organizationId","pluginId","issuer","redirectUri","clientId","clientSecret","clientAuth","from","createdAt") VALUES ($1,$2,$3,$4,$5,$6,$7,'asked',$8::timestamptz) ON CONFLICT DO NOTHING`, s.organizationId, s.pluginId, server.issuer, s.redirectUri, c.clientId, c.clientSecret, c.clientAuth, this.at()))
    return c
  }

  // The key.

  /** Asks the sign-in server for keys, or to forget one. `said`: its own words when it says no. */
  private async post(s: SignInRow, address: string, o: Record<string, string>): Promise<{ status: number; body: unknown; error: { code: string; said: string } | null }> {
    const [id, secret, auth] = [s.clientId ?? '', open(s.clientSecret), (s.clientAuth ?? 'none') as ClientAuth]
    const basic = auth === 'client_secret_basic' && secret !== null
    const headers = { 'content-type': 'application/x-www-form-urlencoded', ...(basic ? { authorization: `Basic ${Buffer.from(`${encodeURIComponent(id)}:${encodeURIComponent(secret)}`).toString('base64')}` } : {}) }
    const res = await this.out(address, { method: 'POST', headers, body: form({ ...o, ...(basic ? {} : { client_id: id }), ...(auth === 'client_secret_post' && secret !== null ? { client_secret: secret } : {}) }) })
    const body = json(res)
    const e = errorShape.safeParse(body)
    return { status: res.status, body, error: e.success ? { code: e.data.error, said: cutText(noHidden([e.data.error, e.data.error_description ?? ''].filter(Boolean).join(': ')), 300) } : null }
  }

  private tokens(s: SignInRow, p: Plugin, r: { status: number; body: unknown; error: { said: string } | null }): Tokens {
    if (r.status >= 500) throw new SignInFault('sign-in-not-answering')
    if (r.status !== 200 || r.error) throw new SignInFault('sign-in-refused', r.error?.said ?? null)
    const t = tokenShape.safeParse(r.body)
    if (!t.success || t.data.token_type.toLowerCase() !== 'bearer') throw new SignInFault('sign-in-not-safe')
    if (madeForAnother(t.data.access_token, p.address)) throw new SignInFault('key-for-another')
    return t.data
  }

  private async fetchKey(s: SignInRow): Promise<void> {
    const [p, code, verifier] = [await this.plugin(s), open(s.code), open(s.verifier)]
    if (!p) throw new SignInFault('signed-out')
    if (!code || !verifier || !s.server || !s.resource) throw new SignInFault('sign-in-broken-off')
    // The address was changed since: what comes back would go to another place than the admin agreed to.
    if (!forThisServer(p.address, s.resource)) throw new SignInFault('sign-in-other-place')
    const t = this.tokens(s, p, await this.post(s, s.server.token_endpoint, { grant_type: 'authorization_code', code, redirect_uri: s.redirectUri, code_verifier: verifier, resource: s.resource }))
    await this.cfg.db.tx(async (q) => {
      await this.hold(q, p)
      await q(`UPDATE "CoworkerSignIn" SET "status" = 'ending', "why" = 'begun-again', "access" = (SELECT x."secret" FROM "CoworkerPlugin" x WHERE x."id" = $2), "tries" = 0, "busyUntil" = NULL, "changedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "pluginId" = $2 AND "status" = 'in'`, s.organizationId, s.pluginId, this.at())
      const rows = await q(`UPDATE "CoworkerSignIn" SET "status" = 'in', "why" = NULL, "code" = NULL, "verifier" = NULL, "wants" = NULL, "scope" = COALESCE($2, "scope"), "refresh" = $3, "keyEndsAt" = $4::timestamptz, "tries" = 0, "busyUntil" = NULL, "changedAt" = $5::timestamptz WHERE "id" = $1 AND "status" = 'back' RETURNING "id"`, s.id, t.scope ?? null, t.refresh_token ? lock(t.refresh_token) : null, this.endsAt(t), this.at())
      if (rows.length === 0) throw new SignInFault('begun-again')
      await this.cfg.plugins.signedIn(q, s, lock(t.access_token))
      await appendRecord(q, { orgId: s.organizationId, event: 'signed-in', actorId: s.userId, summary: `${p.name} (${new URL(s.issuer!).host})` }, new Date(this.now()))
    })
  }

  private endsAt(t: Tokens): string | null { return t.expires_in == null ? null : new Date(this.now() + t.expires_in * 1000).toISOString() }

  /** Tells the service that the sign-in is over. When it cannot be told, the keys are thrown away all the same. */
  private async giveBack(s: SignInRow): Promise<void> {
    const place = s.server?.revocation_endpoint
    for (const [token, kind] of [[open(s.refresh), 'refresh_token'], [open(s.access), 'access_token']] as const) {
      if (!token || !place) continue
      const r = await this.post(s, place, { token, token_type_hint: kind }).catch(() => null)
      if ((r === null || r.status >= 500) && s.tries < MOST_TRIES) return
    }
    await this.cfg.db.tx((q) => endOne(q, s, s.why ?? 'signed-out', null, new Date(this.now())))
  }

  // While people work.

  readonly withKey: WithKey = async (p, call) => {
    const s = p.kind === 'mcp' ? await this.current(p) : null
    if (!s) return call(p)
    const ready = s.keyEndsAt !== null && s.keyEndsAt.getTime() - EARLY_MS <= this.now() ? await this.renew(p, s) : p
    try {
      return await call(ready)
    } catch (e) {
      if (!(e instanceof KeyRefused)) throw e
      const asks = challengeOf(e.challenge)
      if (asks.error === 'insufficient_scope') return this.askAgain(ready, s, asks.scope ?? '')
      if (e.status !== 401) throw e
      // Turned away at the door, so nothing ran: it may be tried once more with a new key.
      const next = await this.renew(ready, s)
      try { return await call(next) } catch (again) { if (again instanceof KeyRefused) return this.askAgain(next, s, null); throw again }
    }
  }

  private async current(p: Plugin): Promise<SignInRow | null> {
    return (await this.cfg.db.tx((q) => q<SignInRow>(`SELECT * FROM "CoworkerSignIn" WHERE "organizationId" = $1 AND "pluginId" = $2 AND "status" = 'in'`, p.organizationId, p.id)))[0] ?? null
  }

  /** Only a person can help now. The admin sees it at the connection, with what was missing. */
  private async askAgain(p: Plugin, s: SignInRow, wants: string | null): Promise<never> {
    if (wants !== null) await this.cfg.db.tx((q) => q(`UPDATE "CoworkerSignIn" SET "wants" = $2 WHERE "id" = $1 AND "status" = 'in'`, s.id, wants.slice(0, 2000)))
    await this.cfg.plugins.went(p, wants !== null ? 'sign-in-more' : 'connect-again')
    throw new NotDoneError('connect-again')
  }

  /** One at a time: many services take back everything when an old renewal key is used twice. The others wait for the new key. */
  private async renew(p: Plugin, s: SignInRow): Promise<Plugin> {
    for (const end = Date.now() + 25_000; Date.now() < end;) {
      const got = await this.cfg.db.tx(async (q): Promise<{ next: Plugin } | { mine: SignInRow } | { gone: true } | null> => {
        // The sign-in is held first: whoever waits here for another one's renewal then reads the new key, not the old.
        await q(`SELECT "id" FROM "CoworkerSignIn" WHERE "id" = $1 FOR UPDATE`, s.id)
        const [now] = await q<Plugin>(`SELECT * FROM "CoworkerPlugin" WHERE "organizationId" = $1 AND "id" = $2`, p.organizationId, p.id)
        if (!now?.secret) return { gone: true }
        if (now.secret !== p.secret) return { next: { ...p, secret: now.secret, fault: now.fault, goodAt: now.goodAt } }
        const [mine] = await q<SignInRow>(`UPDATE "CoworkerSignIn" SET "busyUntil" = $2::timestamptz WHERE "id" = $1 AND "status" = 'in' AND ("busyUntil" IS NULL OR "busyUntil" <= $3::timestamptz) RETURNING *`, s.id, new Date(this.now() + BUSY_MS).toISOString(), this.at())
        return mine ? { mine } : null
      })
      if (got && 'next' in got) return got.next
      if (got && 'gone' in got) throw new NotDoneError('connect-again')
      if (got) return this.renewNow(p, got.mine)
      await new Promise((r) => setTimeout(r, this.cfg.pauseMs ?? 250))
    }
    throw new NotDoneError('tool-not-answering')
  }

  private async renewNow(p: Plugin, s: SignInRow): Promise<Plugin> {
    const refresh = open(s.refresh)
    if (!refresh || !s.server || !s.resource || !forThisServer(p.address, s.resource)) return this.ended(p, s, 'connect-again')
    let t: Tokens
    try {
      t = this.tokens(s, p, await this.post(s, s.server.token_endpoint, { grant_type: 'refresh_token', refresh_token: refresh, resource: s.resource }))
    } catch (e) {
      if (!(e instanceof SignInFault)) throw e
      if (e.why !== 'sign-in-not-answering') return this.ended(p, s, e.why === 'key-for-another' ? 'key-for-another' : 'connect-again')
      await this.cfg.db.tx((q) => q(`UPDATE "CoworkerSignIn" SET "busyUntil" = NULL WHERE "id" = $1 AND "status" = 'in'`, s.id))
      throw new NotDoneError('tool-not-answering')
    }
    const secret = lock(t.access_token)
    await this.cfg.db.tx(async (q) => {
      await this.hold(q, p)
      const kept = await q(`UPDATE "CoworkerSignIn" SET "refresh" = COALESCE($2, "refresh"), "keyEndsAt" = $3::timestamptz, "busyUntil" = NULL WHERE "id" = $1 AND "status" = 'in' RETURNING "id"`, s.id, t.refresh_token ? lock(t.refresh_token) : null, this.endsAt(t))
      // Signed out in the meantime: the new key is not kept.
      if (kept.length === 0) throw new NotDoneError('connect-again')
      await q(`UPDATE "CoworkerPlugin" SET "secret" = $3, "faultAt" = NULL, "fault" = NULL WHERE "organizationId" = $1 AND "id" = $2`, p.organizationId, p.id, secret)
    })
    return { ...p, secret, faultAt: null, fault: null }
  }

  private async ended(p: Plugin, s: SignInRow, why: 'connect-again' | 'key-for-another'): Promise<never> {
    await this.cfg.db.tx((q) => endOne(q, s, why, null, new Date(this.now())))
    await this.cfg.plugins.went(p, why)
    throw new NotDoneError('connect-again')
  }

  /** Always the connection first, then its sign-in, as the page's side does: so no two ever wait for each other. */
  private hold(q: Query, p: Plugin): Promise<unknown> { return q(`SELECT "id" FROM "CoworkerPlugin" WHERE "organizationId" = $1 AND "id" = $2 FOR UPDATE`, p.organizationId, p.id) }

  private async plugin(s: SignInRow): Promise<Plugin | null> {
    return (await this.cfg.db.tx((q) => q<Plugin>(`SELECT * FROM "CoworkerPlugin" WHERE "organizationId" = $1 AND "id" = $2 AND "kind" = 'mcp'`, s.organizationId, s.pluginId)))[0] ?? null
  }
}
