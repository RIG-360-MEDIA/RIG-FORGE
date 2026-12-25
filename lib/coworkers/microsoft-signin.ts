/**
 * A person signs in to Microsoft 365 (page side): one sign-in for each person inside their firm. This side makes the
 * address, takes the answer back and signs out. The keys are fetched and used by the worker alone, see microsoft-keys.ts.
 */
import { createHash, randomBytes } from 'node:crypto'

import type { CoworkerDb, Query } from './db'
import { inOrder, inWords, LOGIN, RETURN_PATH, scopeOf, type MicrosoftPart } from './microsoft-parts'
import { canLock, lockFor, type Owner } from './owner-lock'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import { OPEN_MS, ownOrigin, stateHash } from './sign-in'
import { isAdmin } from './staff'

export interface MicrosoftRow {
  organizationId: string; userId: string; account: string | null; parts: MicrosoftPart[]; granted: MicrosoftPart[]; refresh: string | null; access: string | null; accessEndsAt: Date | null; busyUntil: Date | null; why: string | null; since: Date
  ask: 'open' | 'back' | null; askParts: MicrosoftPart[] | null; askVerifier: string | null; askCode: string | null; askReturn: string | null; askedAt: Date | null; askTries: number
}
export type MicrosoftNo = 'not-allowed' | 'not-found' | 'microsoft-not-set-up' | 'microsoft-off' | 'microsoft-no-part' | 'sign-in-wrong-answer' | 'sign-in-too-late' | 'sign-in-refused' | 'bad-tool'
export type MicrosoftResult = { ok: true; /** Where the browser goes now. */ address?: string } | { ok: false; why: MicrosoftNo }
export interface MicrosoftView {
  /** RIG has registered Forge at Microsoft. */
  setUp: boolean
  /** An admin has turned it on for the firm. */
  on: boolean
  isAdmin: boolean
  state: 'none' | 'finishing' | 'in' | 'again'
  account: string | null
  parts: MicrosoftPart[]
  /** Parts that can be turned on without another sign-in. */
  granted: MicrosoftPart[]
  why: string | null
  since: string | null
  /** How many people of the firm are signed in. Only an admin reads this. */
  people: number | null
}
export interface MicrosoftConfig { db: CoworkerDb; /** Forge's number at Microsoft. */ clientId: string; /** Whether the other half is there too. Its value is never needed here. */ hasSecret: boolean; lockSecret: string; now?: () => number }

/** Everything of a sign-in under way is taken out of the row. */
export const NO_ASK = `"ask" = NULL, "askParts" = NULL, "askState" = NULL, "askVerifier" = NULL, "askCode" = NULL, "askReturn" = NULL, "askedAt" = NULL, "askTries" = 0, "askBusyUntil" = NULL`
/** The row itself stays, without any key: a yes that was given for the old account must not count for the next one. */
const NO_KEYS = `"account" = NULL, "granted" = '{}', "refresh" = NULL, "access" = NULL, "accessEndsAt" = NULL, "busyUntil" = NULL, ${NO_ASK}`
const SIGNED_OUT = `${NO_KEYS}, "parts" = '{}', "why" = NULL`
/** Ended by somebody else. What the person had chosen stays, so their mail waits for them and does not go out through Google unasked. */
const HELD = `${NO_KEYS}, "why" = CASE WHEN "parts" = '{}' THEN NULL ELSE 'microsoft-connect-again' END`

export const firmHasMicrosoft = async (q: Query, orgId: string): Promise<boolean> => (await q(`SELECT 1 AS x FROM "CoworkerMicrosoftFirm" WHERE "organizationId" = $1 AND "on"`, orgId)).length > 0

/** Signed out at once: every use reads the row afresh. Returns how many were signed in. `userId` null: the whole firm. `held`: not by their own choice. */
export async function endMicrosoft(q: Query, orgId: string, userId: string | null, now: Date, held = false): Promise<number> {
  // First every row is held: a sign-in the worker is just finishing is waited for, and then ended like the others.
  const rows = await q<{ was: boolean }>(`SELECT "refresh" IS NOT NULL AS "was" FROM "CoworkerMicrosoft" WHERE "organizationId" = $1 AND ($2::text IS NULL OR "userId" = $2) ORDER BY "userId" FOR UPDATE`, orgId, userId)
  await q(`UPDATE "CoworkerMicrosoft" SET ${held ? HELD : SIGNED_OUT}, "since" = $3::timestamptz, "changedAt" = $3::timestamptz WHERE "organizationId" = $1 AND ($2::text IS NULL OR "userId" = $2)`, orgId, userId, now.toISOString())
  return rows.filter((r) => r.was).length
}

export class MicrosoftSignIns {
  private readonly now: () => Date
  constructor(private readonly cfg: MicrosoftConfig) { this.now = () => new Date((cfg.now ?? Date.now)()) }
  get setUp(): boolean { return this.cfg.clientId !== '' && this.cfg.hasSecret && canLock(this.cfg.lockSecret) }

  private row(q: Query, w: Owner): Promise<MicrosoftRow | undefined> { return q<MicrosoftRow>(`SELECT * FROM "CoworkerMicrosoft" WHERE "organizationId" = $1 AND "userId" = $2 FOR UPDATE`, w.orgId, w.userId).then((r) => r[0]) }

  view(who: Person): Promise<MicrosoftView> {
    return this.cfg.db.tx(async (q) => {
      const [r, admin] = [await this.row(q, who), await isAdmin(q, who)]
      const state = r?.ask === 'back' ? 'finishing' : r?.refresh ? 'in' : (r?.parts ?? []).length > 0 ? 'again' : 'none'
      const people = admin ? Number((await q<{ n: number }>(`SELECT count(*)::int AS "n" FROM "CoworkerMicrosoft" WHERE "organizationId" = $1 AND "refresh" IS NOT NULL`, who.orgId))[0]!.n) : null
      return { setUp: this.setUp, on: await firmHasMicrosoft(q, who.orgId), isAdmin: admin, state, account: r?.account ?? null, parts: inOrder(r?.parts ?? []), granted: inOrder(r?.granted ?? []), why: r?.why ?? null, since: r?.refresh ? r.since.toISOString() : null, people }
    })
  }

  /** Makes the address of Microsoft's own page. Someone who is signed in stays so until the new sign-in is good. */
  begin(who: Person, wanted: readonly MicrosoftPart[], origin: string): Promise<MicrosoftResult> {
    return this.cfg.db.tx(async (q): Promise<MicrosoftResult> => {
      const [parts, own] = [inOrder(wanted), ownOrigin(origin)]
      if (!this.setUp) return { ok: false, why: 'microsoft-not-set-up' }
      if (!(await firmHasMicrosoft(q, who.orgId))) return { ok: false, why: 'microsoft-off' }
      if (parts.length === 0) return { ok: false, why: 'microsoft-no-part' }
      if (!own) return { ok: false, why: 'bad-tool' }
      const [state, verifier, back, now] = [randomBytes(32).toString('base64url'), randomBytes(48).toString('base64url'), `${own}${RETURN_PATH}`, this.now().toISOString()]
      await q(
        `INSERT INTO "CoworkerMicrosoft" ("organizationId","userId","since","ask","askParts","askState","askVerifier","askReturn","askedAt","createdAt","changedAt") VALUES ($1,$2,to_timestamp(0),'open',$3::text[],$4,$5,$6,$7::timestamptz,$7::timestamptz,$7::timestamptz)
         ON CONFLICT ("organizationId","userId") DO UPDATE SET "ask" = 'open', "askParts" = EXCLUDED."askParts", "askState" = EXCLUDED."askState", "askVerifier" = EXCLUDED."askVerifier", "askCode" = NULL, "askReturn" = EXCLUDED."askReturn", "askedAt" = EXCLUDED."askedAt", "askTries" = 0, "askBusyUntil" = NULL, "changedAt" = EXCLUDED."changedAt"`,
        who.orgId, who.userId, parts, stateHash(state), lockFor(this.cfg.lockSecret, who, 'microsoft:verifier', verifier), back, now)
      // learn.microsoft.com/entra/identity-platform/v2-oauth2-auth-code-flow. The page of accounts comes each time, so nobody connects a wrong one unseen.
      const address = `${LOGIN}/authorize?${new URLSearchParams({ client_id: this.cfg.clientId, response_type: 'code', redirect_uri: back, response_mode: 'query', scope: scopeOf(parts), state, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', prompt: 'select_account' }).toString()}`
      return { ok: true, address }
    })
  }

  /** The answer counts once, only for the person who began, only for a sign-in that is open, and not for long. */
  cameBack(who: Person, a: { state: string | null; code: string | null; error: string | null }): Promise<MicrosoftResult> {
    return this.cfg.db.tx(async (q): Promise<MicrosoftResult> => {
      const r = a.state ? await this.row(q, who) : undefined
      const [mine] = r && a.state ? await q(`SELECT 1 AS x FROM "CoworkerMicrosoft" WHERE "organizationId" = $1 AND "userId" = $2 AND "ask" = 'open' AND "askState" = $3`, who.orgId, who.userId, stateHash(a.state)) : []
      if (!r || !mine) return { ok: false, why: 'sign-in-wrong-answer' }
      const over = async (why: MicrosoftNo): Promise<MicrosoftResult> => { await q(`UPDATE "CoworkerMicrosoft" SET ${NO_ASK}, "why" = $3, "changedAt" = $4::timestamptz WHERE "organizationId" = $1 AND "userId" = $2`, who.orgId, who.userId, why, this.now().toISOString()); return { ok: false, why } }
      if (this.now().getTime() - r.askedAt!.getTime() > OPEN_MS) return over('sign-in-too-late')
      if (a.error !== null || !a.code || a.code.length > 8000) return over('sign-in-refused')
      if (!(await firmHasMicrosoft(q, who.orgId))) return over('microsoft-off')
      await q(`UPDATE "CoworkerMicrosoft" SET "ask" = 'back', "askState" = NULL, "askCode" = $3, "why" = NULL, "changedAt" = $4::timestamptz WHERE "organizationId" = $1 AND "userId" = $2`, who.orgId, who.userId, lockFor(this.cfg.lockSecret, who, 'microsoft:code', a.code), this.now().toISOString())
      return { ok: true }
    })
  }

  /** Other parts on or off, as far as Microsoft has agreed already. For more than that a new sign-in is needed. */
  choose(who: Person, wanted: readonly MicrosoftPart[]): Promise<MicrosoftResult> {
    return this.cfg.db.tx(async (q): Promise<MicrosoftResult> => {
      const [r, parts, now] = [await this.row(q, who), inOrder(wanted), this.now()]
      if (!r?.refresh) return { ok: false, why: 'not-found' }
      if (parts.length === 0 || !parts.every((p) => r.granted.includes(p))) return { ok: false, why: 'microsoft-no-part' }
      await q(`UPDATE "CoworkerMicrosoft" SET "parts" = $3::text[], "since" = $4::timestamptz, "changedAt" = $4::timestamptz WHERE "organizationId" = $1 AND "userId" = $2`, who.orgId, who.userId, parts, now.toISOString())
      await appendRecord(q, { orgId: who.orgId, event: 'microsoft-parts', actorId: who.userId, summary: `Microsoft is used for: ${inWords(parts)}` }, now)
      return { ok: true }
    })
  }

  signOut(who: Person): Promise<MicrosoftResult> {
    return this.cfg.db.tx(async (q): Promise<MicrosoftResult> => {
      const now = this.now()
      if ((await endMicrosoft(q, who.orgId, who.userId, now)) > 0) await appendRecord(q, { orgId: who.orgId, event: 'microsoft-signed-out', actorId: who.userId, summary: 'Signed out of Microsoft' }, now)
      return { ok: true }
    })
  }

  /** Off: everybody of the firm is signed out in the same moment. */
  setFirm(who: Person, on: boolean): Promise<MicrosoftResult> {
    return this.cfg.db.tx(async (q): Promise<MicrosoftResult> => {
      if (!(await isAdmin(q, who))) return { ok: false, why: 'not-allowed' }
      const now = this.now()
      if (on && !this.setUp) return { ok: false, why: 'microsoft-not-set-up' }
      await q(`INSERT INTO "CoworkerMicrosoftFirm" ("organizationId","on","byUserId","changedAt") VALUES ($1,$2,$3,$4::timestamptz) ON CONFLICT ("organizationId") DO UPDATE SET "on" = EXCLUDED."on", "byUserId" = EXCLUDED."byUserId", "changedAt" = EXCLUDED."changedAt"`, who.orgId, on, who.userId, now.toISOString())
      const out = on ? 0 : await endMicrosoft(q, who.orgId, null, now, true)
      await appendRecord(q, { orgId: who.orgId, event: on ? 'microsoft-on' : 'microsoft-off', actorId: who.userId, summary: on ? 'Microsoft 365 was turned on for the firm' : `Microsoft 365 was turned off for the firm; ${out} people were signed out` }, now)
      return { ok: true }
    })
  }
}
