/**
 * Sign-ins a person keeps: one per firm, person and site, locked with the firm's own key, with an end date, listed and
 * removable. Only that person's own jobs get them, and only the browser program; no model ever sees one.
 */
import { randomUUID } from 'node:crypto'

import type { CoworkerDb, Query } from './db'
import { PERSON_OFF } from './off'
import { canLock, lockFor, openFor, type Owner } from './owner-lock'
import { appendRecord } from './record'

/** Kept for this long, then gone. The person can remove it sooner. */
export const SIGN_IN_DAYS = 30
const MOST_LETTERS = 2 * 1024 * 1024
const MOST_PER_PERSON = 50

export type { Owner }
export interface KeptSignIn { site: string; since: string; until: string; lastUsed: string | null }
export interface SignInDeps { db: CoworkerDb; /** The installation's secret. Without it nothing is kept at all. */ secret: string; now?: () => Date }

export async function forgetSignIns(q: Query, w: Owner): Promise<number> {
  return (await q(`DELETE FROM "CoworkerSiteSignIn" WHERE "organizationId" = $1 AND "userId" = $2 RETURNING "id"`, w.orgId, w.userId)).length
}

export class SiteSignIns {
  constructor(private readonly d: SignInDeps) {}
  private get now(): Date { return (this.d.now ?? (() => new Date()))() }
  /** Without a key there is no lock, so nothing can be kept. */
  get possible(): boolean { return canLock(this.d.secret) }

  private lock(w: Owner, site: string, text: string): string { return lockFor(this.d.secret, w, site, text) }
  private open(w: Owner, site: string, locked: string): string | null { return openFor(this.d.secret, w, site, locked) }

  async keep(w: Owner, site: string, content: unknown): Promise<'kept' | 'no-key' | 'too-big' | 'too-many'> {
    if (!this.possible) return 'no-key'
    const text = JSON.stringify(content)
    if (text.length > MOST_LETTERS) return 'too-big'
    const now = this.now
    return this.d.db.tx(async (q) => {
      await q(`SELECT pg_advisory_xact_lock(hashtextextended($1, 7203))::text`, `sign-ins:${JSON.stringify([w.orgId, w.userId])}`)
      const [n] = await q<{ n: bigint }>(`SELECT count(*) AS n FROM "CoworkerSiteSignIn" WHERE "organizationId" = $1 AND "userId" = $2 AND "site" <> $3`, w.orgId, w.userId, site)
      if (Number(n?.n ?? 0) >= MOST_PER_PERSON) return 'too-many'
      await q(
        `INSERT INTO "CoworkerSiteSignIn" ("id","organizationId","userId","site","locked","createdAt","expiresAt") VALUES ($1,$2,$3,$4,$5,$6::timestamptz,$7::timestamptz)
         ON CONFLICT ("organizationId","userId","site") DO UPDATE SET "locked" = EXCLUDED."locked", "createdAt" = EXCLUDED."createdAt", "expiresAt" = EXCLUDED."expiresAt", "usedAt" = NULL`,
        randomUUID(), w.orgId, w.userId, site, this.lock(w, site, text), now.toISOString(), new Date(now.getTime() + SIGN_IN_DAYS * 86_400_000).toISOString(),
      )
      await appendRecord(q, { orgId: w.orgId, event: 'sign-in-kept', actorId: w.userId, summary: `Kept a sign-in for ${site}` }, now)
      return 'kept'
    })
  }

  /** This person's sign-ins for one site that still hold good, opened. For the browser program only. */
  async forBrowser(w: Owner, host: string): Promise<unknown[]> {
    if (!this.possible || host === '') return []
    const now = this.now
    const rows = await this.d.db.tx((q) => q<{ site: string; locked: string }>(
      `UPDATE "CoworkerSiteSignIn" SET "usedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "userId" = $2 AND "expiresAt" > $3::timestamptz
       AND ($4 = "site" OR right($4, length("site") + 1) = '.' || "site" OR right("site", length($4) + 1) = '.' || $4) RETURNING "site", "locked"`, w.orgId, w.userId, now.toISOString(), host.toLowerCase()))
    return rows.flatMap((r) => { const text = this.open(w, r.site, r.locked); return text === null ? [] : [JSON.parse(text) as unknown] })
  }

  async list(w: Owner): Promise<KeptSignIn[]> {
    const rows = await this.d.db.tx((q) => q<{ site: string; createdAt: Date; expiresAt: Date; usedAt: Date | null }>(
      `SELECT "site","createdAt","expiresAt","usedAt" FROM "CoworkerSiteSignIn" WHERE "organizationId" = $1 AND "userId" = $2 AND "expiresAt" > $3::timestamptz ORDER BY "site"`, w.orgId, w.userId, this.now.toISOString()))
    return rows.map((r) => ({ site: r.site, since: r.createdAt.toISOString(), until: r.expiresAt.toISOString(), lastUsed: r.usedAt?.toISOString() ?? null }))
  }

  async remove(w: Owner, site: string): Promise<boolean> {
    return this.d.db.tx(async (q) => {
      const gone = await q<{ site: string }>(`DELETE FROM "CoworkerSiteSignIn" WHERE "organizationId" = $1 AND "userId" = $2 AND "site" = $3 RETURNING "site"`, w.orgId, w.userId, site)
      if (gone.length > 0) await appendRecord(q, { orgId: w.orgId, event: 'sign-in-removed', actorId: w.userId, summary: `Removed the sign-in for ${site}` }, this.now)
      return gone.length > 0
    })
  }

  /** Everything of a person who left, and everything past its date. */
  async forget(w: Owner): Promise<number> { return this.d.db.tx((q) => forgetSignIns(q, w)) }
  /** Of everybody who is switched off now, however that came about. */
  async forgetSwitchedOff(): Promise<number> {
    return (await this.d.db.tx((q) => q(`DELETE FROM "CoworkerSiteSignIn" s WHERE ${PERSON_OFF('s."organizationId"', 's."userId"')} RETURNING s."id"`))).length
  }
  async tidy(stillHere?: (q: Query, orgId: string, userId: string) => Promise<boolean>): Promise<number> {
    if (stillHere) {
      const all = await this.d.db.tx((q) => q<{ orgId: string; userId: string }>(`SELECT DISTINCT "organizationId" AS "orgId", "userId" FROM "CoworkerSiteSignIn"`))
      for (const w of all) if (!(await this.d.db.tx((q) => stillHere(q, w.orgId, w.userId)))) await this.forget(w)
    }
    return (await this.d.db.tx((q) => q(`DELETE FROM "CoworkerSiteSignIn" WHERE "expiresAt" <= $1::timestamptz RETURNING "id"`, this.now.toISOString()))).length
  }
}
