/**
 * Cards put before a person: work found on the side, a skill worth keeping, better wording for a repeating job. A card
 * does nothing by itself; only the person's press does. Cards learn to be quiet: every no and every card nobody looks at
 * makes the next one of that kind wait longer, and a kind nobody takes goes off, with the reason kept.
 */
import { randomUUID } from 'node:crypto'

import type { CoworkerDb, Query } from './db'
import type { Person } from './passkeys'
import { appendRecord, cutText } from './record'

export const OFFER_KINDS = ['work', 'goal-met', 'skill', 'skill-change', 'skill-keep', 'skill-unused', 'wording', 'book', 'repeat', 'own-word'] as const
export type OfferKind = (typeof OFFER_KINDS)[number]
export interface NewOffer {
  kind: OfferKind; jobId?: string | null; scheduleId?: string | null
  /** The thing it is about, so the same thing in other words is not offered twice. */
  source: string; sourceLine?: string | null; coworkerId?: string | null
  title: string; why: string; body: Record<string, unknown>; fromOutside?: boolean; label?: number
}
export interface Offer { id: string; organizationId: string; userId: string; kind: OfferKind; jobId: string | null; scheduleId: string | null; source: string; sourceLine: string | null; coworkerId: string | null; title: string; why: string; body: Record<string, unknown>; fromOutside: boolean; label: number; status: 'open' | 'yes' | 'no' | 'gone'; createdAt: Date }
export type OfferView = Pick<Offer, 'id' | 'kind' | 'jobId' | 'scheduleId' | 'sourceLine' | 'coworkerId' | 'title' | 'why' | 'body' | 'fromOutside' | 'createdAt'>
export type NotOffered = 'already-offered' | 'quiet-for-now' | 'switched-off'

const DAY = 86_400_000
/** A thing the person hid does not come back for this long. For a skill, never. */
const HIDDEN_DAYS = 14
const NEVER_AGAIN: readonly OfferKind[] = ['skill', 'skill-keep', 'repeat', 'own-word']
/** Not looked at for this long counts as "ignored". */
const IGNORED_DAYS = 3
const GONE_DAYS = 14
const LONGEST_DAYS = 32
/** Offered so often, never taken, and mostly refused or ignored: this kind goes off. */
const OFF_AFTER = 3
const OFF_SHARE = 0.7
/** These answer something the person set up, so they do not have to earn their place. */
const ALWAYS: readonly OfferKind[] = ['goal-met', 'book']

/** What the person promised: a no to one says nothing about the next, so this kind is never quiet by itself. Only the person turns it off. */
const NEVER_QUIET: readonly OfferKind[] = ['own-word']
/** So begins the reason when a kind went off by itself. */
export const BY_ITSELF = 'Shown '

/** May a card of this kind be put before this person now? The same rows always give the same answer. */
export async function mayOffer(q: Query, who: Person, kind: OfferKind, now: Date): Promise<NotOffered | null> {
  if (ALWAYS.includes(kind)) return null
  const [set] = await q<{ offAt: Date | null; offWhy: string | null; freshFrom: Date | null }>(`SELECT "offAt","offWhy","freshFrom" FROM "CoworkerOfferKind" WHERE "organizationId" = $1 AND "userId" = $2 AND "kind" = $3`, who.orgId, who.userId, kind)
  if (NEVER_QUIET.includes(kind)) return set?.offAt && !(set.offWhy ?? '').startsWith(BY_ITSELF) ? 'switched-off' : null
  if (set?.offAt) return 'switched-off'
  const past = (await q<{ status: string; createdAt: Date; endedAt: Date | null }>(
    `SELECT "status","createdAt","endedAt" FROM "CoworkerOffer" WHERE "organizationId" = $1 AND "userId" = $2 AND "kind" = $3 AND "createdAt" > COALESCE($4::timestamptz, '-infinity') ORDER BY "createdAt" DESC, "id" DESC LIMIT 20`,
    who.orgId, who.userId, kind, set?.freshFrom?.toISOString() ?? null))
    .map((o) => ({ ...o, end: o.status === 'open' && now.getTime() - o.createdAt.getTime() >= IGNORED_DAYS * DAY ? 'gone' : o.status }))
  const unwanted = past.filter((o) => o.end === 'no' || o.end === 'gone').length
  if (past.length >= OFF_AFTER && past.every((o) => o.end !== 'yes') && unwanted / past.length >= OFF_SHARE) {
    const no = past.filter((o) => o.end === 'no').length
    await q(`INSERT INTO "CoworkerOfferKind" ("organizationId","userId","kind","offWhy","offAt") VALUES ($1,$2,$3,$4,$5::timestamptz) ON CONFLICT ("organizationId","userId","kind") DO UPDATE SET "offWhy" = $4, "offAt" = $5::timestamptz`,
      who.orgId, who.userId, kind, `${BY_ITSELF}${past.length} times, never taken: ${no} times no, ${unwanted - no} times not answered.`, now.toISOString())
    return 'switched-off'
  }
  const last = past[0]
  if (last?.end === 'no') return now.getTime() - (last.endedAt ?? last.createdAt).getTime() < DAY ? 'quiet-for-now' : null
  let ignored = 0
  while (past[ignored]?.end === 'gone') ignored += 1
  if (ignored > 0) return now.getTime() - (last!.createdAt.getTime() + IGNORED_DAYS * DAY) < Math.min(LONGEST_DAYS, 2 ** (ignored - 1)) * DAY ? 'quiet-for-now' : null
  return null
}

/** Is this very thing before the person now, or did they hide it? */
export async function hidden(q: Query, who: Person, kind: OfferKind, source: string, now: Date): Promise<boolean> {
  return (await q(
    `SELECT 1 AS x FROM "CoworkerOffer" WHERE "organizationId" = $1 AND "userId" = $2 AND "kind" = $3 AND "source" = $4 AND ("status" = 'open' OR ("status" = 'no' AND ($6::boolean OR "endedAt" > $5::timestamptz))) LIMIT 1`,
    who.orgId, who.userId, kind, source, new Date(now.getTime() - HIDDEN_DAYS * DAY).toISOString(), NEVER_AGAIN.includes(kind))).length > 0
}

/** What a person's own skill, document or reminder is called stays out of the firm's record: no line of it can ever be forgotten. */
const onRecord = (o: { kind: OfferKind; title: string; label?: number }): string => ((o.label ?? 0) >= 2 || ['skill-change', 'skill-keep', 'skill-unused', 'own-word'].includes(o.kind) ? o.kind : `${o.kind}: ${o.title}`)

export async function makeOffer(q: Query, who: Person, o: NewOffer, now: Date): Promise<{ ok: true; id: string } | { ok: false; why: NotOffered }> {
  await q(`SELECT pg_advisory_xact_lock(7241, hashtext($1))::text`, `${who.orgId}\n${who.userId}`)
  if (await hidden(q, who, o.kind, o.source, now)) return { ok: false, why: 'already-offered' }
  const not = await mayOffer(q, who, o.kind, now)
  if (not) return { ok: false, why: not }
  const id = randomUUID()
  await q(
    `INSERT INTO "CoworkerOffer" ("id","organizationId","userId","kind","jobId","scheduleId","source","sourceLine","coworkerId","title","why","body","fromOutside","label","createdAt")
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::boolean,$14::smallint,$15::timestamptz)`,
    id, who.orgId, who.userId, o.kind, o.jobId ?? null, o.scheduleId ?? null, o.source.slice(0, 500), o.sourceLine?.slice(0, 300) ?? null, o.coworkerId ?? null, cutText(o.title, 120), cutText(o.why, 600), JSON.stringify(o.body), o.fromOutside ?? false, o.label ?? 0, now.toISOString())
  await appendRecord(q, { orgId: who.orgId, event: 'offered', jobId: o.jobId ?? null, actorId: o.coworkerId ?? 'forge', summary: onRecord(o) }, now)
  return { ok: true, id }
}

/** What is done when the person says yes. It runs in the same step, so a card is never used up without its effect. */
export interface Choice { /** Which button, when a card has more than one. */ how?: string; projectId?: string | null }
export type Taker = (q: Query, who: Person, offer: Offer & Choice, now: Date) => Promise<{ ok: true; id: string | null } | { ok: false; why: string }>

export class Offers {
  private readonly now: () => number
  constructor(private readonly cfg: { db: CoworkerDb; take: Partial<Record<OfferKind, Taker>>; /** What a no does, where it does something. */ leave?: Partial<Record<OfferKind, Taker>>; now?: () => number }) { this.now = cfg.now ?? Date.now }

  list(who: Person): Promise<OfferView[]> {
    return this.cfg.db.tx((q) => q<OfferView>(
      `SELECT "id","kind","jobId","scheduleId","sourceLine","coworkerId","title","why","body","fromOutside","createdAt" FROM "CoworkerOffer" WHERE "organizationId" = $1 AND "userId" = $2 AND "status" = 'open' ORDER BY "createdAt" DESC, "id" LIMIT 50`, who.orgId, who.userId))
  }

  /** The person's press. Pressed twice, it happens once. */
  async yes(who: Person, id: string, choice: Choice = {}): Promise<{ ok: true; id: string | null } | { ok: false; why: string }> {
    const now = new Date(this.now())
    return this.cfg.db.tx(async (q) => {
      const [o] = await q<Offer>(`SELECT * FROM "CoworkerOffer" WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3 AND "status" = 'open' FOR UPDATE`, id, who.orgId, who.userId)
      if (!o) return { ok: false as const, why: 'not-found' }
      const take = this.cfg.take[o.kind]
      if (!take) return { ok: false as const, why: 'cannot-be-done' }
      const r = await take(q, who, { ...o, how: choice.how, projectId: choice.projectId }, now)
      if (!r.ok) return r
      await this.close(q, who, o, 'yes', null, now)
      return r
    })
  }

  /** `words`: why not, in the person's own words. */
  async no(who: Person, id: string, words: string | null = null): Promise<boolean> {
    const now = new Date(this.now())
    return this.cfg.db.tx(async (q) => {
      const [o] = await q<Offer>(`SELECT * FROM "CoworkerOffer" WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3 AND "status" = 'open' FOR UPDATE`, id, who.orgId, who.userId)
      if (!o) return false
      await this.cfg.leave?.[o.kind]?.(q, who, o, now)
      await this.close(q, who, o, 'no', words?.trim().slice(0, 500) || null, now)
      return true
    })
  }

  private async close(q: Query, who: Person, o: Offer, status: 'yes' | 'no', words: string | null, now: Date): Promise<void> {
    await q(`UPDATE "CoworkerOffer" SET "status" = $2, "words" = $3, "endedAt" = $4::timestamptz WHERE "id" = $1`, o.id, status, words, now.toISOString())
    await appendRecord(q, { orgId: who.orgId, event: `offer-${status}`, jobId: o.jobId, actorId: who.userId, summary: onRecord(o) }, now)
  }

  /** Kinds that went quiet, and why. */
  quiet(who: Person): Promise<Array<{ kind: OfferKind; why: string; since: Date }>> {
    return this.cfg.db.tx((q) => q(`SELECT "kind", "offWhy" AS "why", "offAt" AS "since" FROM "CoworkerOfferKind" WHERE "organizationId" = $1 AND "userId" = $2 AND "offAt" IS NOT NULL ORDER BY "kind"`, who.orgId, who.userId))
  }

  /** The person turns a kind on or off. Turned on, it begins anew. */
  async turn(who: Person, kind: OfferKind, on: boolean): Promise<void> {
    const at = new Date(this.now()).toISOString()
    await this.cfg.db.tx((q) => q(
      `INSERT INTO "CoworkerOfferKind" ("organizationId","userId","kind","offWhy","offAt","freshFrom") VALUES ($1,$2,$3,$4,$5::timestamptz,$6::timestamptz)
       ON CONFLICT ("organizationId","userId","kind") DO UPDATE SET "offWhy" = $4, "offAt" = $5::timestamptz, "freshFrom" = COALESCE($6::timestamptz, "CoworkerOfferKind"."freshFrom")`,
      who.orgId, who.userId, kind, on ? null : 'You turned it off.', on ? null : at, on ? at : null))
  }

  /** The worker calls this every hour: old cards go, so the list stays short. */
  async clean(): Promise<void> {
    const now = this.now()
    await this.cfg.db.tx((q) => q(`UPDATE "CoworkerOffer" SET "status" = 'gone', "endedAt" = $2::timestamptz WHERE "status" = 'open' AND "createdAt" < $1::timestamptz AND NOT "kind" = ANY($3::text[])`, new Date(now - GONE_DAYS * DAY).toISOString(), new Date(now).toISOString(), [...ALWAYS]))
  }
}
