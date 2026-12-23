/**
 * How a job with a skill ended, and what follows from it. Worked out by the program every hour: a job counts as "well" when
 * it was finished and the person did not correct it within a day. Then a skill on trial earns its place or is put away.
 */
import { isCorrection } from './correction'
import type { CoworkerDb, Query } from './db'
import { makeOffer, type Taker } from './offers'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import { isBad, isProven, setState, type Counts } from './skill-book'
import { outcomeOf, type Ended } from './standing-outcome'

const DAY = 86_400_000
/** So long the person has to say that something was wrong. */
const WAIT_MS = DAY
/** A later correction still counts, up to this. */
const LATE_DAYS = 14
const AT_ONCE = 200
/** After so many uses the person is asked once whether it is worth keeping. */
const ASK_AFTER = 10
const UNUSED_DAYS = 30

type EndedAs = 'well' | 'corrected' | 'failed' | 'stopped'
interface Use { organizationId: string; jobId: string; skillId: string; noteId: string | null; userId: string; at: Date; ended: EndedAs | null; rootId: string; status: string; statusReason: string | null; outcome: string | null; endedAt: Date }

/** Uses whose job came to an end, or in whose talk the person wrote something since. A trial counts for nothing. */
const OPEN_USES = `WITH RECURSIVE up AS (
    SELECT u."organizationId" AS o, u."jobId" AS "use", u."skillId" AS s, j."id" AS id, j."parentJobId" AS p FROM "CoworkerSkillUse" u JOIN "CoworkerJob" j ON j."organizationId" = u."organizationId" AND j."id" = u."jobId"
      WHERE u."how" IN ('read','chosen') AND (u."ended" IS NULL OR (u."ended" = 'well' AND u."at" > $1::timestamptz - make_interval(days => ${LATE_DAYS})))
    UNION SELECT up.o, up."use", up.s, j."id", j."parentJobId" FROM up JOIN "CoworkerJob" j ON j."organizationId" = up.o AND j."id" = up.p)
  SELECT u."organizationId", u."jobId", u."skillId", u."noteId", u."userId", u."at", u."ended", r."id" AS "rootId", r."status", r."statusReason", r."outcome", r."updatedAt" AS "endedAt"
  FROM up JOIN "CoworkerJob" r ON r."organizationId" = up.o AND r."id" = up.id AND up.p IS NULL JOIN "CoworkerSkillUse" u ON u."organizationId" = up.o AND u."jobId" = up."use" AND u."skillId" = up.s
  WHERE r."mode" IS DISTINCT FROM 'trial' AND ((u."ended" IS NULL AND r."status" IN ('done','failed','stopped') AND r."updatedAt" <= $1::timestamptz - interval '1 day')
    OR EXISTS (SELECT 1 FROM "CoworkerMessage" m WHERE m."organizationId" = up.o AND m."jobId" = r."id" AND m."role" = 'person' AND m."createdAt" > GREATEST(u."at", COALESCE(u."settledAt", u."at"))))
  ORDER BY u."at", u."jobId", u."skillId" LIMIT ${AT_ONCE}`

/** null: too early to say. */
export function endedAs(job: Ended, corrected: boolean, endedFor: number): EndedAs | null {
  if (corrected) return 'corrected'
  const o = outcomeOf(job)
  if (o === null || endedFor < WAIT_MS) return null
  if (o === 'stuck' || o === 'partly') return 'failed'
  // Our own service failed, or the person stopped it: that says nothing about the skill.
  return o === 'failed' || o === 'stopped' ? 'stopped' : 'well'
}

export async function settleUses(db: CoworkerDb, now: Date): Promise<number> {
  const uses = await db.tx((q) => q<Use>(OPEN_USES, now.toISOString()))
  let settled = 0
  for (const u of uses) {
    settled += await db.tx(async (q) => {
      const said = await q<{ text: string }>(`SELECT "text" FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" = $2 AND "role" = 'person' AND "createdAt" > $3::timestamptz ORDER BY "seq" LIMIT 200`, u.organizationId, u.rootId, u.at.toISOString())
      const end = endedAs(u, said.some((m) => isCorrection(m.text)), now.getTime() - u.endedAt.getTime())
      // Looked at now: only a newer message brings it up again.
      await q(`UPDATE "CoworkerSkillUse" SET "ended" = COALESCE($4, "ended"), "settledAt" = $5::timestamptz WHERE "organizationId" = $1 AND "jobId" = $2 AND "skillId" = $3`, u.organizationId, u.jobId, u.skillId, end, now.toISOString())
      if (end === null || end === u.ended) return 0
      if (u.noteId) await judge(q, { orgId: u.organizationId, userId: u.userId }, u.skillId, u.noteId, now)
      return 1
    })
  }
  return settled
}

interface SkillRow { scope: 'me' | 'firm'; userId: string; state: 'in-use' | 'on-trial' | 'off'; name: string }
/** Only the version in use is judged, by its own uses: a new version begins anew. */
async function judge(q: Query, who: Person, skillId: string, noteId: string, now: Date): Promise<void> {
  const [s] = await q<SkillRow>(`SELECT s."scope", s."userId", s."state", n."topic" AS "name" FROM "CoworkerSkill" s JOIN "CoworkerNote" n ON n."id" = s."noteId" WHERE s."organizationId" = $1 AND s."id" = $2 AND s."noteId" = $3 FOR UPDATE OF s`, who.orgId, skillId, noteId)
  if (!s) return
  const [n] = await q<{ well: bigint; corrected: bigint; failed: bigint }>(
    `SELECT count(*) FILTER (WHERE "ended" = 'well') AS "well", count(*) FILTER (WHERE "ended" = 'corrected') AS "corrected", count(*) FILTER (WHERE "ended" = 'failed') AS "failed" FROM "CoworkerSkillUse" WHERE "organizationId" = $1 AND "skillId" = $2 AND "noteId" = $3`, who.orgId, skillId, noteId)
  const c: Counts = { used: 0, well: Number(n!.well), corrected: Number(n!.corrected), failed: Number(n!.failed), lastUsed: null }
  const to = s.state !== 'on-trial' ? null : isBad(c) ? 'off' : isProven(c) ? 'in-use' : null
  if (to) await q(`UPDATE "CoworkerSkill" SET "state" = $3 WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, skillId, to)
  // The firm's own skills are the admin's: they see the counts on the list and get no card.
  if (s.scope !== 'me' || (!isBad(c) && c.well + c.corrected + c.failed < ASK_AFTER)) return
  const source = `keep:${noteId}`
  if ((await q(`SELECT 1 AS x FROM "CoworkerOffer" WHERE "organizationId" = $1 AND "userId" = $2 AND "kind" = 'skill-keep' AND "source" = $3`, who.orgId, s.userId, source)).length > 0) return
  const past = `It helped ${times(c.well)} and was corrected or not finished ${times(c.corrected + c.failed)}.`
  await makeOffer(q, { orgId: who.orgId, userId: s.userId }, { kind: 'skill-keep', source, title: `Keep using "${s.name}"?`, why: to === 'off' ? `${past} It was new, so it is put away for now.` : past, body: { skillId, noteId, ...{ well: c.well, corrected: c.corrected, failed: c.failed } } }, now)
}
const times = (n: number): string => (n === 0 ? 'never' : n === 1 ? 'once' : `${n} times`)

const idIn = (body: Record<string, unknown>): string => (typeof body.skillId === 'string' ? body.skillId : '')
export const keepSkill: Taker = async (q, who, o, now) => ((await setState(q, who, idIn(o.body), 'in-use', now)) ? { ok: true, id: idIn(o.body) } : { ok: false, why: 'not-found' })
export const leaveSkill: Taker = async (q, who, o, now) => ((await setState(q, who, idIn(o.body), 'off', now)) ? { ok: true, id: idIn(o.body) } : { ok: false, why: 'not-found' })

const listIn = (body: Record<string, unknown>): string[] => (Array.isArray(body.skills) ? body.skills.map((s: unknown) => (typeof s === 'object' && s !== null && 'skillId' in s ? String(s.skillId) : '')).filter(Boolean) : [])
/** An own skill nobody read or changed since $1. One a repeating job names is in use, however rarely it runs, and one the person keeps stays. */
const UNUSED = `s."scope" = 'me' AND s."state" <> 'off' AND NOT s."pinned" AND n."changedAt" <= $1::timestamptz
       AND NOT EXISTS (SELECT 1 FROM "CoworkerSkillUse" u WHERE u."organizationId" = s."organizationId" AND u."skillId" = s."id" AND u."how" IN ('read','chosen') AND u."at" > $1::timestamptz)
       AND NOT EXISTS (SELECT 1 FROM "CoworkerSchedule" c WHERE c."organizationId" = s."organizationId" AND c."userId" = s."userId" AND c."status" <> 'ended' AND strpos(lower(c."goal"), s."topic") > 0)`
/** The person was asked and wants to keep it. */
const SAID_KEEP = `o."status" = 'no' AND o."body"->'skills' @> jsonb_build_array(jsonb_build_object('skillId', s."id"))`

/** After half a year it goes without a question: kept with all its versions and still on the page, only not offered any more. */
export const AWAY_AFTER_DAYS = 180
export async function putAwayOld(db: CoworkerDb, now: Date): Promise<number> {
  return db.tx(async (q) => {
    const rows = await q<{ organizationId: string; userId: string }>(
      `UPDATE "CoworkerSkill" x SET "state" = 'off' WHERE x."id" IN (SELECT s."id" FROM "CoworkerSkill" s JOIN "CoworkerNote" n ON n."id" = s."noteId"
         WHERE ${UNUSED} AND NOT EXISTS (SELECT 1 FROM "CoworkerOffer" o WHERE o."organizationId" = s."organizationId" AND o."userId" = s."userId" AND o."kind" = 'skill-unused' AND ${SAID_KEEP}) LIMIT 1000 FOR UPDATE OF s SKIP LOCKED)
       RETURNING x."organizationId", x."userId"`, new Date(now.getTime() - AWAY_AFTER_DAYS * DAY).toISOString())
    for (const r of rows) await appendRecord(q, { orgId: r.organizationId, event: 'skill-put-away', jobId: null, actorId: 'forge', summary: `own skill of ${r.userId}: not used for ${AWAY_AFTER_DAYS} days` }, now)
    return rows.length
  })
}

/** One card for all skills of a person nobody used for a month. */
export async function offerUnused(db: CoworkerDb, now: Date): Promise<number> {
  const old = new Date(now.getTime() - UNUSED_DAYS * DAY).toISOString()
  const rows = await db.tx((q) => q<{ organizationId: string; userId: string; skillId: string; name: string }>(
    `SELECT s."organizationId", s."userId", s."id" AS "skillId", n."topic" AS "name" FROM "CoworkerSkill" s JOIN "CoworkerNote" n ON n."id" = s."noteId"
     WHERE ${UNUSED}
       AND NOT EXISTS (SELECT 1 FROM "CoworkerOffer" o WHERE o."organizationId" = s."organizationId" AND o."userId" = s."userId" AND o."kind" = 'skill-unused' AND (o."status" = 'open' OR (${SAID_KEEP})))
     ORDER BY s."organizationId", s."userId", n."changedAt", s."id" LIMIT 1000`, old))
  const people = new Map<string, typeof rows>()
  for (const r of rows) { const k = JSON.stringify([r.organizationId, r.userId]); people.set(k, [...(people.get(k) ?? []), r]) }
  let made = 0
  for (const theirs of people.values()) {
    const some = theirs.slice(0, 10)
    const who: Person = { orgId: some[0]!.organizationId, userId: some[0]!.userId }
    const r = await db.tx((q) => makeOffer(q, who, { kind: 'skill-unused', source: `unused:${some.map((s) => s.skillId).join(',')}`, title: some.length === 1 ? `Put "${some[0]!.name}" away?` : `Put ${some.length} skills away?`, why: `Not used for ${UNUSED_DAYS} days: ${some.map((s) => s.name).join(', ')}. You can take them back at any time.`, body: { skills: some.map((s) => ({ skillId: s.skillId, name: s.name })) } }, now))
    if (r.ok) made += 1
  }
  return made
}
export const putUnusedAway: Taker = async (q, who, o, now) => {
  let done = 0
  for (const id of listIn(o.body)) if (await setState(q, who, id, 'off', now)) done += 1
  return done > 0 ? { ok: true, id: null } : { ok: false, why: 'not-found' }
}
