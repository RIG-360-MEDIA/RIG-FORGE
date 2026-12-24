/**
 * How often a coworker's drafts go out as they were written (SP24): the honest number for "can I trust it with this?".
 * Counted by code from the yes and no of the person, after each finished job. No words are kept, a number is only shown
 * from ten drafts on, and it changes no right by itself.
 */
import type { CoworkerDb, Query } from './db'
import { wordsOf } from './memory-sound'
import type { Person } from './passkeys'

export type DraftEnd = 'as-written' | 'small' | 'large' | 'not-used'
export interface DraftCount { coworkerId: string; /** emails, posts, documents or messages. */ place: string; drafts: number; asWritten: number; small: number; large: number; notUsed: number; /** Of a hundred: sent as written or with small changes. Null until there are ten. */ good: number | null }

const ENOUGH = 10
const DAYS = 180
/** This much of the words is still there: a small change. */
const SMALL = 0.8

/** How far apart are the first version and the one that went out? */
export function apart(before: string, after: string): 'as-written' | 'small' | 'large' {
  const [a, b] = [wordsOf(before), wordsOf(after)]
  if (a.join(' ') === b.join(' ')) return 'as-written'
  const left = new Map<string, number>()
  for (const w of a) left.set(w, (left.get(w) ?? 0) + 1)
  let both = 0
  for (const w of b) { const n = left.get(w) ?? 0; if (n > 0) { both++; left.set(w, n - 1) } }
  return both >= Math.max(a.length, b.length) * SMALL ? 'small' : 'large'
}

export interface EndedDraft { actionId: string; coworkerId: string; place: string; how: DraftEnd }
export async function markDrafts(q: Query, who: Person, drafts: readonly EndedDraft[], now: Date): Promise<void> {
  for (const d of drafts) {
    await q(`INSERT INTO "CoworkerDraftMark" ("actionId","organizationId","userId","coworkerId","place","how","at") VALUES ($1,$2,$3,$4,$5,$6,$7::timestamptz) ON CONFLICT ("actionId") DO NOTHING`, d.actionId, who.orgId, who.userId, d.coworkerId, d.place, d.how, now.toISOString())
  }
}

interface Row { coworkerId: string; place: string; how: DraftEnd; n: number }
function counted(rows: readonly Row[]): DraftCount[] {
  const out = new Map<string, DraftCount>()
  for (const r of rows) {
    const key = `${r.coworkerId}\n${r.place}`
    const c = out.get(key) ?? { coworkerId: r.coworkerId, place: r.place, drafts: 0, asWritten: 0, small: 0, large: 0, notUsed: 0, good: null }
    const field = r.how === 'as-written' ? 'asWritten' : r.how === 'not-used' ? 'notUsed' : r.how
    out.set(key, { ...c, drafts: c.drafts + r.n, [field]: c[field] + r.n })
  }
  return [...out.values()].map((c) => ({ ...c, good: c.drafts >= ENOUGH ? Math.floor(((c.asWritten + c.small) / c.drafts) * 100) : null })).sort((a, b) => b.drafts - a.drafts || (a.coworkerId + a.place < b.coworkerId + b.place ? -1 : 1))
}
const since = (now: Date): string => new Date(now.getTime() - DAYS * 86_400_000).toISOString()
const COUNT = (mine: string): string => `SELECT "coworkerId","place","how", count(*)::int AS n FROM "CoworkerDraftMark" WHERE "organizationId" = $1 AND "at" > $2::timestamptz ${mine} GROUP BY 1, 2, 3`

/** The person's own drafts of the last half year. */
export const myDrafts = (db: CoworkerDb, who: Person, now = new Date()): Promise<DraftCount[]> => db.tx(async (q) => counted(await q<Row>(COUNT(`AND "userId" = $3`), who.orgId, since(now), who.userId)))
/** For an admin: the whole firm in numbers, nobody's name and nobody's words. Null for anybody else. */
export const firmDrafts = (db: CoworkerDb, who: Person, now = new Date()): Promise<DraftCount[] | null> => db.tx(async (q) => {
  const admin = await q(`SELECT 1 AS x FROM "User" WHERE "id" = $1 AND "organizationId" = $2 AND "isActive" AND "role"::text IN ('ADMIN','SUPER_ADMIN')`, who.userId, who.orgId)
  return admin.length === 0 ? null : counted(await q<Row>(COUNT(''), who.orgId, since(now)))
})
