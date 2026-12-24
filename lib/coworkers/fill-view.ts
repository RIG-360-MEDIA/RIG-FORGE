/** For admins: what fills the model's memory at its fullest, over all jobs of the last month. Numbers only: no job, person or word is named. */
import type { CoworkerDb } from './db'
import { PARTS, type Part } from './fill'
import type { Person } from './passkeys'
import { isAdmin } from './staff'

const DAYS = 30
/** `room`: what the smallest model used here can read at once. */
export interface FillView { days: number; jobs: number; average: number; most: number; room: number | null; parts: Array<{ part: Part; tokens: number }> }

const n = (part: Part): string => `COALESCE(("fill"->>'${part}')::int, 0)`
const ALL = PARTS.map(n).join(' + ')

/** Null for anyone who is not an admin of this firm. Each job counts once, at the call where it held most. */
export async function fillView(db: CoworkerDb, who: Person, now = new Date()): Promise<FillView | null> {
  return db.tx(async (q) => {
    if (!(await isAdmin(q, who))) return null
    const [r] = await q<Record<Part, unknown> & { jobs: unknown; average: unknown; most: unknown; room: number | null }>(
      `WITH full_ AS (SELECT DISTINCT ON ("jobId") "jobId", "fill", "modelId", ${ALL} AS "n" FROM "CoworkerModelCall"
         WHERE "organizationId" = $1 AND "createdAt" >= $2::timestamptz AND "status" = 'done' AND "fill" IS NOT NULL AND "requestKey" ~ '^t[0-9]+b?$' ORDER BY "jobId", "n" DESC)
       SELECT count(*) AS "jobs", avg("n") AS "average", max("n") AS "most", ${PARTS.map((p) => `avg(${n(p)}) AS "${p}"`).join(', ')},
         (SELECT min(m."contextTokens") FROM "CoworkerModel" m WHERE m."organizationId" IN ($1, '*') AND m."id" IN (SELECT "modelId" FROM full_)) AS "room" FROM full_`,
      who.orgId, new Date(now.getTime() - DAYS * 86_400_000).toISOString())
    const whole = (v: unknown): number => Math.round(Number(v ?? 0))
    return { days: DAYS, jobs: whole(r?.jobs), average: whole(r?.average), most: whole(r?.most), room: r?.room ?? null, parts: PARTS.map((part) => ({ part, tokens: whole(r?.[part]) })) }
  })
}
