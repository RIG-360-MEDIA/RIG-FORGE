/**
 * An admin signs in to a tool server (page side). The page writes the wish down, shows the full address the worker made
 * ready, and takes the answer when the admin comes back. Forge never opens the address by itself, and nothing here talks
 * to the outside: see sign-in-run.ts.
 */
import { createHash, randomUUID } from 'node:crypto'

import { encryptSecret } from '@/lib/secret-box'

import type { CoworkerDb, Query } from './db'
import { noHidden } from './letters'
import { RETURN_PATH, SIGN_IN_WORDS, type SignInServer, type SignInWhy } from './oauth'
import type { Person } from './passkeys'
import { appendRecord, cutText } from './record'
import { isAdmin } from './staff'

export interface SignInRow {
  id: string; organizationId: string; pluginId: string; userId: string; status: 'asked' | 'open' | 'back' | 'in' | 'ending' | 'over'; why: SignInWhy | null; said: string | null
  redirectUri: string; resource: string | null; issuer: string | null; server: SignInServer | null; clientId: string | null; clientSecret: string | null; clientAuth: string | null
  scope: string | null; wants: string | null; address: string | null; stateHash: string | null; verifier: string | null; code: string | null; refresh: string | null; access: string | null; keyEndsAt: Date | null
  tries: number; busyUntil: Date | null; createdAt: Date; changedAt: Date
}
/** Time to sign in at the other side. */
export const OPEN_MS = 15 * 60_000
export const stateHash = (state: string): string => createHash('sha256').update(state).digest('hex')

/**
 * `ready`: `address` is there for the person who began, to read in full and to open themselves. `host` is the place it leads
 * to; `strange`: its name is written with letters that can look like others, so the page warns.
 */
export interface SignInView {
  state: 'getting-ready' | 'ready' | 'finishing' | 'signed-in' | 'failed'; words: string; said: string | null; mine: boolean
  address: string | null; host: string | null; strange: boolean; until: Date | null; returnAddress: string; /** The number of Forge at this service must be typed in. */ needsNumber: boolean; at: Date
}
export type SignInFailure = 'not-allowed' | 'not-found' | 'bad-tool' | 'no-lock' | SignInWhy
export type SignInResult = { ok: true; pluginId: string } | { ok: false; why: SignInFailure }

/** Where the other side may send the person back to: Forge itself, over a safe line (or this very PC, while developing). */
export const ownOrigin = (origin: string): string | null => {
  if (!URL.canParse(origin)) return null
  const u = new URL(origin)
  return u.origin === origin && (u.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(u.hostname)) ? u.origin : null
}

/** The connection is gone or has another key now: the service is told by the worker, and what was under way stops. */
export async function endSignIns(q: Query, orgId: string, pluginId: string, now: Date): Promise<number> {
  const rows = await q(`UPDATE "CoworkerSignIn" SET "status" = CASE WHEN "status" = 'in' THEN 'ending' ELSE 'over' END, "why" = 'signed-out', "tries" = 0, "busyUntil" = NULL, "address" = NULL, "stateHash" = NULL, "verifier" = NULL, "code" = NULL, "access" = CASE WHEN "status" = 'in' THEN (SELECT p."secret" FROM "CoworkerPlugin" p WHERE p."id" = "pluginId") END, "changedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "pluginId" = $2 AND "status" IN ('asked','open','back','in') RETURNING "id"`, orgId, pluginId, now.toISOString())
  return rows.length
}

export class SignIns {
  private readonly now: () => Date
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) { this.now = () => new Date((cfg.now ?? Date.now)()) }

  private asAdmin<T extends { ok: boolean }>(who: Person, fn: (q: Query) => Promise<T>): Promise<T | { ok: false; why: SignInFailure }> {
    return this.cfg.db.tx(async (q) => ((await isAdmin(q, who)) ? fn(q) : { ok: false, why: 'not-allowed' }))
  }

  /** Someone who is signed in already stays so until the new sign-in is good. */
  begin(who: Person, pluginId: string, origin: string): Promise<SignInResult> {
    return this.asAdmin(who, async (q): Promise<SignInResult> => {
      const [p] = await q<{ name: string }>(`SELECT "name" FROM "CoworkerPlugin" WHERE "organizationId" = $1 AND "id" = $2 AND "kind" = 'mcp' FOR UPDATE`, who.orgId, pluginId)
      const own = ownOrigin(origin)
      if (!p) return { ok: false, why: 'not-found' }
      if (!own) return { ok: false, why: 'bad-tool' }
      const now = this.now().toISOString()
      await q(`UPDATE "CoworkerSignIn" SET "status" = 'over', "why" = 'begun-again', "address" = NULL, "stateHash" = NULL, "verifier" = NULL, "code" = NULL, "changedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "pluginId" = $2 AND "status" IN ('asked','open','back')`, who.orgId, pluginId, now)
      // Old ones say nothing any more.
      await q(`DELETE FROM "CoworkerSignIn" WHERE "organizationId" = $1 AND "pluginId" = $2 AND "status" = 'over' AND "no" < (SELECT max("no") FROM "CoworkerSignIn" WHERE "organizationId" = $1 AND "pluginId" = $2)`, who.orgId, pluginId)
      await q(`INSERT INTO "CoworkerSignIn" ("id","organizationId","pluginId","userId","redirectUri","createdAt","changedAt") VALUES ($1,$2,$3,$4,$5,$6::timestamptz,$6::timestamptz)`, randomUUID(), who.orgId, pluginId, who.userId, `${own}${RETURN_PATH}`, now)
      await appendRecord(q, { orgId: who.orgId, event: 'sign-in-begun', actorId: who.userId, summary: p.name }, this.now())
      return { ok: true, pluginId }
    })
  }

  /** The number (and secret) this service gave to Forge. It is kept for the sign-in server that was named last, and only for that one. */
  number(who: Person, pluginId: string, a: { clientId: string; clientSecret: string | null }): Promise<SignInResult> {
    return this.asAdmin(who, async (q): Promise<SignInResult> => {
      const [s] = await q<SignInRow>(`SELECT * FROM "CoworkerSignIn" WHERE "organizationId" = $1 AND "pluginId" = $2 AND "issuer" IS NOT NULL ORDER BY "no" DESC LIMIT 1`, who.orgId, pluginId)
      if (!s) return { ok: false, why: 'not-found' }
      const secret = a.clientSecret ? encryptSecret(a.clientSecret) : null
      if (a.clientSecret && !secret) return { ok: false, why: 'no-lock' }
      if (!/^[\x21-\x7e]{1,2000}$/.test(a.clientId)) return { ok: false, why: 'bad-tool' }
      await q(`INSERT INTO "CoworkerSignInClient" ("organizationId","pluginId","issuer","redirectUri","clientId","clientSecret","from","createdAt") VALUES ($1,$2,$3,$4,$5,$6,'admin',$7::timestamptz)
               ON CONFLICT ("organizationId","pluginId","issuer","redirectUri") DO UPDATE SET "clientId" = EXCLUDED."clientId", "clientSecret" = EXCLUDED."clientSecret", "clientAuth" = NULL, "from" = 'admin', "createdAt" = EXCLUDED."createdAt"`, who.orgId, pluginId, s.issuer, s.redirectUri, a.clientId, secret, this.now().toISOString())
      return { ok: true, pluginId }
    })
  }

  /**
   * The admin came back from the other side. The answer counts once, only for the person who began, only for a sign-in that
   * is open, and only when it says it comes from the server this one was begun with.
   */
  cameBack(who: Person, a: { state: string | null; code: string | null; iss: string | null; error: string | null; description: string | null }): Promise<SignInResult> {
    return this.asAdmin(who, async (q): Promise<SignInResult> => {
      const [s] = a.state ? await q<SignInRow>(`SELECT * FROM "CoworkerSignIn" WHERE "stateHash" = $1 AND "organizationId" = $2 AND "userId" = $3 AND "status" = 'open' FOR UPDATE`, stateHash(a.state), who.orgId, who.userId) : []
      if (!s) return { ok: false, why: 'sign-in-wrong-answer' }
      const over = async (why: SignInWhy, said: string | null = null): Promise<SignInResult> => { await endOne(q, s, why, said, this.now()); return { ok: false, why } }
      if (this.now().getTime() - s.changedAt.getTime() > OPEN_MS) return over('sign-in-too-late')
      // Its own words are not shown when it may be another server that speaks.
      if (a.iss !== null ? a.iss !== s.issuer : s.server?.authorization_response_iss_parameter_supported === true) return over('sign-in-wrong-answer')
      if (a.error !== null || !a.code || a.code.length > 8000) return over('sign-in-refused', a.error === null ? null : cutText(noHidden([a.error, a.description ?? ''].filter(Boolean).join(': ')), 300))
      const code = encryptSecret(a.code)
      if (!code) return over('sign-in-broken-off')
      await q(`UPDATE "CoworkerSignIn" SET "status" = 'back', "code" = $2, "stateHash" = NULL, "address" = NULL, "tries" = 0, "busyUntil" = NULL, "changedAt" = $3::timestamptz WHERE "id" = $1`, s.id, code, this.now().toISOString())
      return { ok: true, pluginId: s.pluginId }
    })
  }

  /** Nobody can use the connection any more, and the service is told that its key is no longer needed. */
  signOut(who: Person, pluginId: string): Promise<SignInResult> {
    return this.asAdmin(who, async (q): Promise<SignInResult> => {
      const [p] = await q<{ name: string; status: string }>(`SELECT "name","status" FROM "CoworkerPlugin" WHERE "organizationId" = $1 AND "id" = $2 FOR UPDATE`, who.orgId, pluginId)
      const now = this.now()
      if (!p || (await endSignIns(q, who.orgId, pluginId, now)) === 0) return { ok: false, why: 'not-found' }
      await q(`UPDATE "CoworkerPlugin" SET "secret" = NULL, "status" = CASE WHEN "status" = 'on' THEN 'off' ELSE "status" END, "onWhenGood" = false, "goodAt" = NULL, "faultAt" = NULL, "fault" = NULL, "changedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, pluginId, now.toISOString())
      await appendRecord(q, { orgId: who.orgId, event: 'signed-out', actorId: who.userId, summary: p.name }, now)
      return { ok: true, pluginId }
    })
  }

  /** The newest sign-in of each connection, for an admin. */
  async list(who: Person): Promise<Record<string, SignInView>> {
    return this.cfg.db.tx(async (q) => {
      if (!(await isAdmin(q, who))) return {}
      const rows = await q<SignInRow>(`SELECT DISTINCT ON ("pluginId") * FROM "CoworkerSignIn" WHERE "organizationId" = $1 AND NOT ("status" IN ('ending','over') AND "why" IN ('signed-out','begun-again')) ORDER BY "pluginId", "no" DESC`, who.orgId)
      return Object.fromEntries(rows.map((r) => [r.pluginId, viewOf(r, who, this.now())]))
    })
  }
}

export async function endOne(q: Query, s: SignInRow, why: SignInWhy, said: string | null, now: Date): Promise<void> {
  await q(`UPDATE "CoworkerSignIn" SET "status" = 'over', "why" = $2, "said" = $3, "stateHash" = NULL, "address" = NULL, "verifier" = NULL, "code" = NULL, "refresh" = NULL, "access" = NULL, "busyUntil" = NULL, "changedAt" = $4::timestamptz WHERE "id" = $1 AND "status" = $5`, s.id, why, said, now.toISOString(), s.status)
}

export function viewOf(r: SignInRow, who: Person, now: Date): SignInView {
  const mine = r.userId === who.userId
  const until = r.status === 'open' ? new Date(r.changedAt.getTime() + OPEN_MS) : null
  const late = until !== null && now > until
  const why: SignInWhy | null = late ? 'sign-in-too-late' : r.status === 'over' ? r.why ?? 'sign-in-broken-off' : null
  const state: SignInView['state'] = why ? 'failed' : ({ asked: 'getting-ready', open: 'ready', back: 'finishing', in: 'signed-in', ending: 'finishing', over: 'failed' } as const)[r.status]
  const address = state === 'ready' && mine ? r.address : null
  const host = state === 'ready' && r.address ? new URL(r.address).host : null
  const said = { 'getting-ready': 'Forge is asking the service how to sign in.', ready: mine ? 'Read the address first. Open it only if you know this place, and sign in there.' : 'Another admin is signing in now.', finishing: 'Almost done.', 'signed-in': 'Signed in.', failed: SIGN_IN_WORDS[why ?? 'sign-in-broken-off'] }
  return { state, words: said[state], said: state === 'failed' ? r.said : null, mine, address, host, strange: host !== null && /(^|\.)xn--/.test(host), until, returnAddress: r.redirectUri, needsNumber: why === 'sign-in-needs-number', at: r.changedAt }
}
