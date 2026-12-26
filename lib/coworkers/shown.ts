/**
 * Learning by watching (F18). Only the person at the computer can start and stop it, for one tab or one program. The
 * computer sends which things were pressed and which boxes were filled, never what was typed. The person reads the steps
 * here and removes any before a coworker may see them. Everything is deleted after seven days.
 */
import { randomUUID } from 'node:crypto'

import { z } from 'zod'

import type { CoworkerDb, Query } from './db'
import { noHidden } from './letters'
import { redact } from './record'
import { HOW, type ShownStep } from './step-words'

const DAYS_KEPT = 7
const MAX_KEPT = 20
export const MAX_STEPS = 300

export const shownSchema = z.strictObject({
  place: z.string().min(1).max(200),
  steps: z.array(z.strictObject({ how: z.enum(HOW), what: z.string().max(1_000), where: z.string().max(300), address: z.string().max(2_000).optional(), came: z.enum(['typed', 'back', 'tab', 'asked']).optional() })).min(1).max(MAX_STEPS),
})
export type ShownIn = z.infer<typeof shownSchema>
export interface ShownView { id: string; place: string; steps: ShownStep[]; createdAt: Date; expiresAt: Date }
type Owner = { orgId: string; userId: string }

/** Long numbers, emails and keys on a button or in a title belong to one job, not to a way of working. */
const clean = (s: string, max: number): string => redact(noHidden(s.normalize('NFC'), ' ').replace(/\s+/g, ' ').trim()).slice(0, max)

/** Only the way to a page: no name or password in front, nothing after "?". */
const pageOf = (address: string | undefined): string | null => { if (!address || !URL.canParse(address)) return null; const u = new URL(address); return /^https?:$/.test(u.protocol) ? `${u.origin}${u.pathname}` : null }

/** Called with the computer's own signed request. */
export async function keepShown(q: Query, who: Owner & { computerId: string }, raw: ShownIn, now: Date): Promise<string | null> {
  const place = clean(raw.place, 120)
  const steps = raw.steps.map((s) => ({ how: s.how, what: clean(s.what, s.how === 'said' ? 600 : 160), where: clean(s.where, 160), ...(pageOf(s.address) ? { address: pageOf(s.address)! } : {}), ...(s.came ? { came: s.came } : {}) })).filter((s) => s.what !== '' || s.how === 'open')
  if (place === '' || steps.length === 0) return null
  const have = await q(`SELECT 1 AS x FROM "CoworkerShown" WHERE "organizationId" = $1 AND "userId" = $2 AND "expiresAt" > $3::timestamptz`, who.orgId, who.userId, now.toISOString())
  if (have.length >= MAX_KEPT) return null
  const id = randomUUID()
  await q(
    `INSERT INTO "CoworkerShown" ("id","organizationId","userId","computerId","place","steps","createdAt","expiresAt") VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::timestamptz,$8::timestamptz)`,
    id, who.orgId, who.userId, who.computerId, place, JSON.stringify(steps), now.toISOString(), new Date(now.getTime() + DAYS_KEPT * 86_400_000).toISOString(),
  )
  return id
}

export async function shownFor(q: Query, who: Owner, id: string, now: Date): Promise<ShownView | null> {
  const [r] = await q<ShownView>(`SELECT "id","place","steps","createdAt","expiresAt" FROM "CoworkerShown" WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3 AND "expiresAt" > $4::timestamptz`, id, who.orgId, who.userId, now.toISOString())
  return r ?? null
}

export class Shown {
  private readonly now: () => number
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) { this.now = cfg.now ?? Date.now }
  private at = (): string => new Date(this.now()).toISOString()

  list(who: Owner): Promise<ShownView[]> {
    return this.cfg.db.tx((q) => q<ShownView>(`SELECT "id","place","steps","createdAt","expiresAt" FROM "CoworkerShown" WHERE "organizationId" = $1 AND "userId" = $2 AND "expiresAt" > $3::timestamptz ORDER BY "createdAt" DESC`, who.orgId, who.userId, this.at()))
  }
  /** Takes steps out for good. `seen` is how many there were on the person's screen. */
  async cut(who: Owner, id: string, keep: readonly number[], seen: number): Promise<boolean> {
    return this.cfg.db.tx(async (q) => {
      const [r] = await q<{ steps: ShownStep[] }>(`SELECT "steps" FROM "CoworkerShown" WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3 FOR UPDATE`, id, who.orgId, who.userId)
      if (!r || r.steps.length !== seen) return false
      const steps = r.steps.filter((_, i) => keep.includes(i))
      if (steps.length === 0) return false
      await q(`UPDATE "CoworkerShown" SET "steps" = $2::jsonb WHERE "id" = $1`, id, JSON.stringify(steps))
      return true
    })
  }
  async remove(who: Owner, id: string): Promise<boolean> {
    return (await this.cfg.db.tx((q) => q(`DELETE FROM "CoworkerShown" WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3 RETURNING "id"`, id, who.orgId, who.userId))).length === 1
  }
  /** The worker calls this every hour. */
  async clean(): Promise<void> {
    await this.cfg.db.tx(async (q) => {
      await q(`DELETE FROM "CoworkerShown" WHERE "expiresAt" <= $1::timestamptz`, this.at())
      // The copy in the job that made the skill goes too, so that job cannot be continued any more.
      await q(`UPDATE "CoworkerJob" SET "method" = NULL WHERE "skillId" LIKE 'shown:%' AND "method" IS NOT NULL AND "status" IN ('done','stopped','failed') AND "createdAt" <= $1::timestamptz`, new Date(this.now() - DAYS_KEPT * 86_400_000).toISOString())
    })
  }
}
