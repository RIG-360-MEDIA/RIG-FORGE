/**
 * A person's own sign-in at Autodesk (page side): one per person inside their firm. The page makes the address, takes the
 * answer when the person comes back, signs out, and holds the firm's switch. Nothing here talks to the outside: the worker
 * fetches, renews and gives back the keys (autodesk-keys.ts).
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto'

import { decryptSecret, encryptSecret } from '@/lib/secret-box'

import type { CoworkerDb, Query } from './db'
import { noHidden } from './letters'
import type { Person } from './passkeys'
import { appendRecord, cutText } from './record'
import { OPEN_MS, stateHash } from './sign-in'
import { isAdmin } from './staff'

/** https://aps.autodesk.com/en/docs/oauth/v2/reference/http/authorize-GET/ */
export const AUTODESK = 'https://developer.api.autodesk.com'
export const AUTODESK_RETURN = '/api/coworkers/autodesk/signed-in'
/** A sign-in that nobody uses ends after 15 days: https://aps.autodesk.com/en/docs/oauth/v2/reference/http/gettoken-POST/ */
export const UNUSED_MS = 15 * 86_400_000
const KEY_MS = 60 * 60_000

export interface AutodeskApp { clientId: string; clientSecret: string }
/** Forge's own number at Autodesk. Both or nothing. */
export function autodeskApp(env: Readonly<Record<string, string | undefined>>): AutodeskApp | null {
  const [clientId, clientSecret] = [env.APS_CLIENT_ID ?? '', env.APS_CLIENT_SECRET ?? '']
  return /^[\x21-\x39\x3b-\x7e]{1,200}$/.test(clientId) && /^[\x21-\x7e]{1,400}$/.test(clientSecret) ? { clientId, clientSecret } : null
}

export type AutodeskWhy = 'refused' | 'wrong-answer' | 'too-late' | 'not-answering' | 'app-refused' | 'cut-off' | 'connect-again' | 'signed-out' | 'begun-again'
const WHY: Readonly<Record<AutodeskWhy, string>> = {
  refused: 'Autodesk did not agree to the sign-in.', 'wrong-answer': 'The answer did not belong to this sign-in, so nothing was taken over. Begin again.', 'too-late': 'The sign-in took too long. Begin again.',
  'not-answering': 'Autodesk did not answer. Try again later.', 'app-refused': 'Autodesk did not accept Forge itself. Tell whoever runs Forge: the number or the secret of Forge at Autodesk is wrong.',
  'cut-off': 'The sign-in was cut off. Begin again.', 'connect-again': 'The sign-in at Autodesk has ended. Please connect again.', 'signed-out': 'Disconnected.', 'begun-again': 'A new sign-in was begun.',
}
export const autodeskWords = (why: string): string => (Object.hasOwn(WHY, why) ? WHY[why as AutodeskWhy] : WHY['cut-off'])

export interface AutodeskRow {
  id: string; organizationId: string; userId: string; status: 'open' | 'back' | 'in' | 'ending' | 'over'; why: AutodeskWhy | null; said: string | null; comments: boolean; account: string | null; redirectUri: string
  verifier: string | null; code: string | null; access: string | null; refresh: string | null; keyEndsAt: Date | null; turn: number; tries: number; busyUntil: Date | null; changedAt: Date
}
export interface AutodeskView {
  /** The owner has registered Forge at Autodesk. */ setUp: boolean; on: boolean; admin: boolean
  state: 'none' | 'finishing' | 'signed-in' | 'failed'; words: string; said: string | null; comments: boolean; since: Date | null
  /** Whose account at Autodesk this is. Null: not connected, or Autodesk did not say. */ account: string | null
}
export type AutodeskFailure = 'autodesk-not-set-up' | 'autodesk-off' | 'not-allowed' | 'not-found' | 'bad-tool' | 'no-lock' | `autodesk-${AutodeskWhy}`
export type AutodeskResult = { ok: true; address?: string } | { ok: false; why: AutodeskFailure }

/** Whose key it is stands inside the lock: a row that was moved to somebody else does not open. */
type Owner = Pick<AutodeskRow, 'organizationId' | 'userId'>
export function seal(o: Owner, text: string): string | null { return encryptSecret(JSON.stringify([o.organizationId, o.userId, text])) }
export function unseal(o: Owner, locked: string | null): string | null {
  const text = locked?.startsWith('v1:') ? decryptSecret(locked) : null
  if (text === null) return null
  const [org, user, inside] = JSON.parse(text) as string[]
  return org === o.organizationId && user === o.userId ? inside ?? null : null
}

/**
 * Holds every sign-in of one person, or of the firm, until this transaction ends. Without it the worker could turn "back" into
 * "in" between two looks here, and the sign-in would be missed by both. Always the same order, and always the first thing a
 * transaction holds (before jobs and before the record), so two that wait for each other cannot come about.
 */
export async function lockAutodesk(q: Query, orgId: string, userId: string | null): Promise<void> {
  await q(`SELECT "id" FROM "CoworkerAutodeskSignIn" WHERE "organizationId" = $1 AND ($2::text IS NULL OR "userId" = $2) ORDER BY "no" FOR UPDATE`, orgId, userId)
}

/**
 * Over at once, for one person or for the whole firm: from here on nobody gets the key. Where there is one, the worker still
 * tells Autodesk and then throws it away.
 */
export async function endAutodesk(q: Query, orgId: string, userId: string | null, why: 'signed-out' | 'begun-again', now: Date): Promise<number> {
  await lockAutodesk(q, orgId, userId)
  const mine = `"organizationId" = $1 AND ($2::text IS NULL OR "userId" = $2)`
  const held = await q(`UPDATE "CoworkerAutodeskSignIn" SET "status" = 'ending', "why" = $3, "said" = NULL, "account" = NULL, "tries" = 0, "busyUntil" = NULL, "changedAt" = $4::timestamptz WHERE ${mine} AND "status" = 'in' RETURNING "id"`, orgId, userId, why, now.toISOString())
  const begun = await q<{ status: string }>(`DELETE FROM "CoworkerAutodeskSignIn" WHERE ${mine} AND "status" IN ('open','back','over') RETURNING "status"`, orgId, userId)
  return held.length + begun.filter((r) => r.status !== 'over').length
}
export const autodeskOn = async (q: Query, orgId: string): Promise<boolean> => (await q(`SELECT 1 AS x FROM "CoworkerAutodeskFirm" WHERE "organizationId" = $1 AND "on"`, orgId)).length === 1

const ownOrigin = (origin: string): string | null => {
  const u = URL.canParse(origin) ? new URL(origin) : null
  return u?.origin === origin && (u.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(u.hostname)) ? origin : null
}

export class AutodeskSignIns {
  private readonly now: () => Date
  /** `clientId`: Forge's number at Autodesk, null while the owner has not registered Forge there. */
  constructor(private readonly cfg: { db: CoworkerDb; clientId: string | null; now?: () => number }) { this.now = () => new Date((cfg.now ?? Date.now)()) }

  /**
   * Smallest rights: reading. Writing only for a person who wants their coworkers to comment on issues. `openid email` gives the
   * account's address and nothing else of the profile: https://aps.autodesk.com/en/docs/profile/v2/developers_guide/custom_scopes/
   */
  begin(who: Person, a: { comments: boolean }, origin: string): Promise<AutodeskResult> {
    return this.cfg.db.tx(async (q): Promise<AutodeskResult> => {
      if (this.cfg.clientId === null) return { ok: false, why: 'autodesk-not-set-up' }
      if (!(await autodeskOn(q, who.orgId))) return { ok: false, why: 'autodesk-off' }
      const own = ownOrigin(origin)
      if (!own) return { ok: false, why: 'bad-tool' }
      const [now, owner] = [this.now().toISOString(), { organizationId: who.orgId, userId: who.userId }]
      const [state, verifier] = [randomBytes(32).toString('base64url'), randomBytes(48).toString('base64url')]
      const locked = seal(owner, verifier)
      if (!locked) return { ok: false, why: 'no-lock' }
      // Whoever is connected stays so until the new sign-in is good. Old ones say nothing any more.
      await lockAutodesk(q, who.orgId, who.userId)
      await q(`DELETE FROM "CoworkerAutodeskSignIn" WHERE "organizationId" = $1 AND "userId" = $2 AND "status" IN ('open','back','over')`, who.orgId, who.userId)
      await q(`INSERT INTO "CoworkerAutodeskSignIn" ("id","organizationId","userId","comments","redirectUri","stateHash","verifier","createdAt","changedAt") VALUES ($1,$2,$3,$4,$5,$6,$7,$8::timestamptz,$8::timestamptz)`, randomUUID(), who.orgId, who.userId, a.comments, `${own}${AUTODESK_RETURN}`, stateHash(state), locked, now)
      const u = new URL(`${AUTODESK}/authentication/v2/authorize`)
      const ask = { response_type: 'code', client_id: this.cfg.clientId, redirect_uri: `${own}${AUTODESK_RETURN}`, scope: `openid email data:read${a.comments ? ' data:write' : ''}`, state, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
        // Always asks who it is: on a shared PC somebody else may still be signed in at Autodesk. The nonce is asked for with openid.
        prompt: 'login', nonce: randomBytes(16).toString('base64url') }
      for (const [k, v] of Object.entries(ask)) u.searchParams.set(k, v)
      return { ok: true, address: u.href }
    })
  }

  /** The answer counts once, only for the person who began, and only while that sign-in is open. */
  cameBack(who: Person, a: { state: string | null; code: string | null; error: string | null; description: string | null }): Promise<AutodeskResult> {
    return this.cfg.db.tx(async (q): Promise<AutodeskResult> => {
      const [s] = a.state ? await q<AutodeskRow>(`SELECT * FROM "CoworkerAutodeskSignIn" WHERE "stateHash" = $1 AND "organizationId" = $2 AND "userId" = $3 AND "status" = 'open' FOR UPDATE`, stateHash(a.state), who.orgId, who.userId) : []
      if (!s) return { ok: false, why: 'autodesk-wrong-answer' }
      const over = async (why: AutodeskWhy, said: string | null = null): Promise<AutodeskResult> => { await endAutodeskRow(q, s, why, said, this.now()); return { ok: false, why: `autodesk-${why}` } }
      if (this.now().getTime() - s.changedAt.getTime() > OPEN_MS) return over('too-late')
      if (!(await autodeskOn(q, who.orgId))) return over('signed-out')
      if (a.error !== null || !a.code || a.code.length > 8000) return over('refused', a.error === null ? null : plainSaid(a.error, a.description))
      const code = seal(s, a.code)
      if (!code) return over('cut-off')
      await q(`UPDATE "CoworkerAutodeskSignIn" SET "status" = 'back', "code" = $2, "stateHash" = NULL, "changedAt" = $3::timestamptz WHERE "id" = $1`, s.id, code, this.now().toISOString())
      return { ok: true }
    })
  }

  signOut(who: Person): Promise<AutodeskResult> {
    return this.cfg.db.tx(async (q): Promise<AutodeskResult> => {
      if ((await endAutodesk(q, who.orgId, who.userId, 'signed-out', this.now())) === 0) return { ok: false, why: 'not-found' }
      await appendRecord(q, { orgId: who.orgId, event: 'signed-out', actorId: who.userId, summary: 'Autodesk' }, this.now())
      return { ok: true }
    })
  }

  /** The firm's switch, for an admin. Off ends every sign-in of the firm, so no key lies about unused. */
  turn(who: Person, on: boolean): Promise<AutodeskResult> {
    return this.cfg.db.tx(async (q): Promise<AutodeskResult> => {
      if (!(await isAdmin(q, who))) return { ok: false, why: 'not-allowed' }
      if (on && this.cfg.clientId === null) return { ok: false, why: 'autodesk-not-set-up' }
      const now = this.now()
      await q(`INSERT INTO "CoworkerAutodeskFirm" ("organizationId","on","byUserId","changedAt") VALUES ($1,$2,$3,$4::timestamptz) ON CONFLICT ("organizationId") DO UPDATE SET "on" = EXCLUDED."on", "byUserId" = EXCLUDED."byUserId", "changedAt" = EXCLUDED."changedAt"`, who.orgId, on, who.userId, now.toISOString())
      const ended = on ? 0 : await endAutodesk(q, who.orgId, null, 'signed-out', now)
      await appendRecord(q, { orgId: who.orgId, event: on ? 'autodesk-on' : 'autodesk-off', actorId: who.userId, summary: on ? 'people may connect Autodesk' : `Autodesk was turned off: ${ended} sign-ins ended` }, now)
      return { ok: true }
    })
  }

  look(who: Person): Promise<AutodeskView> {
    return this.cfg.db.tx(async (q) => {
      const rows = await q<AutodeskRow>(`SELECT * FROM "CoworkerAutodeskSignIn" WHERE "organizationId" = $1 AND "userId" = $2 AND NOT ("status" IN ('ending','over') AND "why" IN ('signed-out','begun-again')) ORDER BY "no" DESC`, who.orgId, who.userId)
      const [on, admin] = [await autodeskOn(q, who.orgId), await isAdmin(q, who)]
      return { setUp: this.cfg.clientId !== null, on, admin, ...stateOf(rows, this.now().getTime()) }
    })
  }
}

/** The address of an account as Autodesk says it. It is outside text, so whatever is no plain address counts as not said. */
export function plainAccount(raw: unknown): string | null {
  const a = typeof raw === 'string' ? raw.trim() : ''
  return a.length <= 200 && /^[\p{L}\p{N}._%+'-]{1,100}@(?:[\p{L}\p{N}-]+\.)+[\p{L}\p{N}-]{2,}$/u.test(a) ? a : null
}

/** Autodesk's own words when it says no: for the person only, short and without hidden letters. */
export const plainSaid = (error: string, more: string | null | undefined): string => cutText(noHidden([error, more ?? ''].filter(Boolean).join(': ')), 290)

export async function endAutodeskRow(q: Query, s: AutodeskRow, why: AutodeskWhy, said: string | null, now: Date): Promise<void> {
  if (why === 'signed-out' || why === 'begun-again') { await q(`DELETE FROM "CoworkerAutodeskSignIn" WHERE "id" = $1 AND "status" = $2`, s.id, s.status); return }
  await q(`UPDATE "CoworkerAutodeskSignIn" SET "status" = 'over', "why" = $2, "said" = $3, "account" = NULL, "stateHash" = NULL, "verifier" = NULL, "code" = NULL, "refresh" = NULL, "access" = NULL, "busyUntil" = NULL, "changedAt" = $4::timestamptz WHERE "id" = $1 AND "status" = $5`, s.id, why, said, now.toISOString(), s.status)
}

/** The newest that says something: one that failed is told, but whoever is still connected by an older one is told that first. */
function stateOf(rows: readonly AutodeskRow[], now: number): Pick<AutodeskView, 'state' | 'words' | 'said' | 'comments' | 'since' | 'account'> {
  const [r, held] = [rows[0], rows.find((x) => x.status === 'in')]
  const failed = (why: AutodeskWhy, said: string | null = null) => ({ state: 'failed' as const, words: WHY[why], said, comments: false, since: null, account: null })
  if (r?.status === 'back') return { state: 'finishing', words: 'Almost done.', said: null, comments: r.comments, since: null, account: null }
  if (held?.keyEndsAt) {
    if (now > held.keyEndsAt.getTime() - KEY_MS + UNUSED_MS) return failed('connect-again')
    const note = r && r !== held && r.status === 'over' ? ` The new sign-in did not work: ${WHY[r.why ?? 'cut-off']}` : ''
    return { state: 'signed-in', words: `Connected.${note}`, said: null, comments: held.comments, since: held.changedAt, account: held.account }
  }
  return r?.status === 'over' ? failed(r.why ?? 'cut-off', r.said) : { state: 'none', words: 'Not connected.', said: null, comments: false, since: null, account: null }
}
