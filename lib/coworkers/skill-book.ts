/**
 * The past of a skill and how it does: its last twenty versions, who changed it and why, and how often it helped. Any
 * version can be put back. Counts come from what jobs really did with it, never from a coworker's word.
 */
import type { CoworkerDb, Query } from './db'
import { cleanResult } from './planted'
import { coworkerFor } from './mates'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import { COWORKERS } from './people'
import { changedLines, hints, lostTooMuch, rulesLost, type LineChange, type RulesLost } from './skill-check'
import { Skills, skillsFor, type Skill, type SkillFailure, type SkillState } from './skills'
import { stamp } from './words'

/** A skill a coworker wrote is "on trial" until it helped this often and was right this often. Set before any test ran. */
export const PROVEN_AFTER = 5
export const PROVEN_SHARE = 0.8
/** Corrected or not finished this often, and more often than it helped: it is put away. */
export const PUT_AWAY_AFTER = 3

export interface Counts { used: number; well: number; corrected: number; failed: number; lastUsed: Date | null }
const NONE: Counts = { used: 0, well: 0, corrected: 0, failed: 0, lastUsed: null }
export interface Version {
  no: number; name: string; useWhen: string; steps: string; says: string[]
  by: string; why: string | null; at: Date; fromOutside: boolean; inUse: boolean
  /** The job a coworker learned it from. The link is only for the one whose job it was. */
  learnedOn: Date | null; jobId: string | null; wasShown: boolean
  /** What this version changed. Empty for the first one. */
  changed: LineChange[]
  counts: Counts
}
interface VersionDb { no: number; noteId: string; name: string; useWhen: string; steps: string; says: string[]; byName: string | null; why: string | null; at: Date; fromOutside: boolean; inUse: boolean; learned: boolean; ownJob: string | null; jobAt: Date | null; wasShown: boolean | null }

/** A skill of the person's own or of their firm. Forge's own have no row here. */
const SEEN = `s."organizationId" = $1 AND (s."scope" = 'firm' OR s."userId" = $2)`
const COUNTS = `count(*) AS "used", count(*) FILTER (WHERE u."ended" = 'well') AS "well", count(*) FILTER (WHERE u."ended" = 'corrected') AS "corrected", count(*) FILTER (WHERE u."ended" = 'failed') AS "failed", max(u."at") AS "lastUsed"`
type CountsDb = Record<'used' | 'well' | 'corrected' | 'failed', bigint> & { lastUsed: Date | null }
const counts = (c: CountsDb | undefined): Counts => (c ? { used: Number(c.used), well: Number(c.well), corrected: Number(c.corrected), failed: Number(c.failed), lastUsed: c.lastUsed } : NONE)

/** Newest first; null when this person may not see it. */
export async function versionsOf(q: Query, who: Person, skillId: string): Promise<Version[] | null> {
  const rows = await q<VersionDb>(
    `SELECT v."no", v."noteId", v."name", v."useWhen", v."steps", v."says", v."why", v."at", v."fromOutside", (v."noteId" = s."noteId") AS "inUse", (v."jobId" IS NOT NULL) AS "learned",
            CASE WHEN j."userId" = $2 THEN j."id" END AS "ownJob", j."createdAt" AS "jobAt", (j."skillId" LIKE 'shown:%') AS "wasShown", (SELECT p."name" FROM "User" p WHERE p."id" = v."by" AND p."organizationId" = $1) AS "byName"
     FROM "CoworkerSkillVersion" v JOIN "CoworkerSkill" s ON s."id" = v."skillId" AND s."organizationId" = v."organizationId" LEFT JOIN "CoworkerJob" j ON j."organizationId" = v."organizationId" AND j."id" = v."jobId"
     WHERE v."skillId" = $3 AND ${SEEN} ORDER BY v."no" DESC`, who.orgId, who.userId, skillId)
  if (rows.length === 0) return null
  const used = new Map((await q<CountsDb & { noteId: string }>(`SELECT u."noteId", ${COUNTS} FROM "CoworkerSkillUse" u WHERE u."organizationId" = $1 AND u."skillId" = $2 AND u."how" IN ('read','chosen') AND u."noteId" IS NOT NULL GROUP BY u."noteId"`, who.orgId, skillId)).map((c) => [c.noteId, c]))
  return rows.map((v, i): Version => {
    const before = rows[i + 1]
    return {
      no: v.no, name: v.name, useWhen: v.useWhen, steps: v.steps, says: v.says, by: v.byName ?? 'Someone who left', why: v.why, at: v.at, fromOutside: v.fromOutside, inUse: v.inUse,
      learnedOn: v.learned ? v.jobAt ?? v.at : null, jobId: v.ownJob, wasShown: v.wasShown ?? false,
      changed: before ? changedLines(before.steps, v.steps) : [], counts: counts(used.get(v.noteId)),
    }
  })
}

/** Uses the transaction that is open already, so that all of it happens or none. */
const inside = (q: Query): CoworkerDb => ({ tx: (fn) => fn(q) })

/**
 * Puts an old version back as a new one, so nothing is lost. What was not proven or came from outside stays marked so:
 * putting it back does not make it better than it was.
 */
export async function putBack(db: CoworkerDb, who: Person, skillId: string, no: number, now: () => number = Date.now): Promise<{ ok: true; id: string } | { ok: false; why: SkillFailure }> {
  return db.tx(async (q) => {
    const [v] = await q<{ noteId: string; name: string; useWhen: string; steps: string; says: string[]; jobId: string | null; fromOutside: boolean; scope: 'me' | 'firm'; inUse: boolean }>(
      `SELECT v.*, s."scope", (v."noteId" = s."noteId") AS "inUse" FROM "CoworkerSkillVersion" v JOIN "CoworkerSkill" s ON s."id" = v."skillId" WHERE v."skillId" = $3 AND v."no" = $4::int AND ${SEEN} FOR UPDATE OF s`, who.orgId, who.userId, skillId, no)
    if (!v) return { ok: false, why: 'not-found' }
    if (v.inUse) return { ok: true, id: v.noteId }
    const r = await new Skills({ db: inside(q), now }).own.write(who, { scope: v.scope, projectId: null, topic: v.name, useWhen: v.useWhen, text: v.steps })
    if (!r.ok) return r
    await q(`UPDATE "CoworkerNote" SET "says" = $3::text[], "why" = $4, "fromOutside" = $5::boolean WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, r.id, v.says, `Version ${no} was put back`, v.fromOutside)
    await q(`UPDATE "CoworkerSkillVersion" SET "jobId" = $3, "fromOutside" = $4::boolean WHERE "organizationId" = $1 AND "noteId" = $2`, who.orgId, r.id, v.jobId, v.fromOutside)
    const [past] = await q<CountsDb>(`SELECT ${COUNTS} FROM "CoworkerSkillUse" u WHERE u."organizationId" = $1 AND u."skillId" = $2 AND u."noteId" = $3`, who.orgId, skillId, v.noteId)
    if (v.jobId !== null && !isProven(counts(past))) await q(`UPDATE "CoworkerSkill" SET "state" = 'on-trial' WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, skillId)
    return { ok: true, id: r.id }
  })
}

export const isProven = (c: Counts): boolean => c.well >= PROVEN_AFTER && c.well / (c.well + c.corrected + c.failed) >= PROVEN_SHARE
export const isBad = (c: Counts): boolean => c.corrected + c.failed >= PUT_AWAY_AFTER && c.corrected + c.failed > c.well

/** Own skills nobody used for so long are marked as old on the page. Later they are put away (skill-settle.ts). */
export const OLD_AFTER_DAYS = 60
export interface Shelf { id: string; skillId: string; name: string; from: Skill['from']; state: SkillState; counts: Counts; versions: number; pinned: boolean; old: boolean }
/** Every skill the person may use with its counts. For Forge's and the firm's only this person's own jobs are counted. */
export async function skillShelf(q: Query, who: Person, now: Date = new Date()): Promise<Shelf[]> {
  const all = await skillsFor(q, who)
  const used = new Map((await q<CountsDb & { skillId: string }>(`SELECT u."skillId", ${COUNTS} FROM "CoworkerSkillUse" u WHERE u."organizationId" = $1 AND u."userId" = $2 AND u."how" IN ('read','chosen') GROUP BY u."skillId"`, who.orgId, who.userId)).map((c) => [c.skillId, c]))
  const many = new Map((await q<{ skillId: string; n: bigint }>(`SELECT v."skillId", count(*) AS n FROM "CoworkerSkillVersion" v JOIN "CoworkerSkill" s ON s."id" = v."skillId" WHERE ${SEEN} GROUP BY v."skillId"`, who.orgId, who.userId)).map((v) => [v.skillId, Number(v.n)]))
  const kept = new Map((await q<{ id: string; pinned: boolean; changedAt: Date }>(`SELECT s."id", s."pinned", n."changedAt" FROM "CoworkerSkill" s JOIN "CoworkerNote" n ON n."id" = s."noteId" WHERE ${SEEN}`, who.orgId, who.userId)).map((k) => [k.id, k]))
  return all.map((s) => {
    const [c, k] = [counts(used.get(s.skillId)), kept.get(s.skillId)]
    const last = Math.max(k?.changedAt.getTime() ?? 0, c.lastUsed?.getTime() ?? 0)
    return { id: s.id, skillId: s.skillId, name: s.name, from: s.from, state: s.state, counts: c, versions: many.get(s.skillId) ?? 1, pinned: k?.pinned ?? false, old: s.from === 'me' && k !== undefined && !k.pinned && now.getTime() - last >= OLD_AFTER_DAYS * 86_400_000 }
  })
}

/** "Keep this one": it is never put away for being old. Only the person's own skills are ever put away by themselves. */
export async function pinSkill(q: Query, who: Person, skillId: string, pinned: boolean): Promise<boolean> {
  return (await q(`UPDATE "CoworkerSkill" SET "pinned" = $4::boolean WHERE "id" = $3 AND "organizationId" = $1 AND "scope" = 'me' AND "userId" = $2 RETURNING "id"`, who.orgId, who.userId, skillId, pinned)).length === 1
}

/** Put away: kept with all its versions, but not offered any more. Their own by the person, the firm's by an admin. */
export async function setState(q: Query, who: Person, skillId: string, state: 'in-use' | 'off', now: Date): Promise<boolean> {
  const rows = await q<{ topic: string; scope: string }>(
    `UPDATE "CoworkerSkill" s SET "state" = $4 WHERE s."id" = $3 AND s."organizationId" = $1 AND ((s."scope" = 'me' AND s."userId" = $2) OR (s."scope" = 'firm' AND EXISTS (SELECT 1 FROM "User" u WHERE u."id" = $2 AND u."organizationId" = $1 AND u."isActive" AND u."role"::text IN ('ADMIN','SUPER_ADMIN'))))
     RETURNING s."topic", s."scope"`, who.orgId, who.userId, skillId, state)
  if (!rows[0]) return false
  await appendRecord(q, { orgId: who.orgId, event: state === 'off' ? 'skill-put-away' : 'skill-in-use', jobId: null, actorId: who.userId, summary: rows[0].scope === 'me' ? 'own skill' : `firm: ${rows[0].topic}` }, now)
  return true
}

/** What a person sees before they accept a skill a coworker wrote: only the changed lines, what got lost, and where it is from. */
export interface Proposal { id: string; name: string; useWhen: string; steps: string; says: string[]; why: string | null; fromOutside: boolean; learnedFrom: string | null; jobId: string | null; replaces: Skill['from'] | null; changed: LineChange[]; lost: RulesLost | null; muchShorter: boolean; hints: string[] }
const GROUPS = new Set(COWORKERS.flatMap((c) => c.tools.map((t) => t.split('.')[0]!)))
/** Tools a text names in the way a coworker sees them, such as mail__send, that this coworker does not have. */
const lacking = (tools: readonly string[] | null) => (steps: string): string[] => (tools === null ? [] : [...new Set([...steps.matchAll(/\b([a-z]{3,20})(?:__|\.)([a-z][a-zA-Z]{1,30})\b/g)].filter((m) => GROUPS.has(m[1]!) && !tools.includes(`${m[1]}.*`) && !tools.includes(`${m[1]}.${m[2]}`)).map((m) => m[0]))])

export async function proposals(q: Query, who: Person): Promise<Proposal[]> {
  const rows = await q<{ coworkerId: string | null; id: string; topic: string; useWhen: string | null; text: string; says: string[] | null; why: string | null; fromOutside: boolean; jobId: string | null; jobAt: Date | null; shown: boolean | null }>(
    `SELECT n."id", n."topic", n."useWhen", n."text", n."says", n."why", n."fromOutside", j."id" AS "jobId", j."coworkerId", j."createdAt" AS "jobAt", (j."skillId" LIKE 'shown:%') AS "shown"
     FROM "CoworkerNote" n LEFT JOIN "CoworkerJob" j ON j."organizationId" = n."organizationId" AND j."id" = n."jobId" AND j."userId" = $2
     WHERE n."organizationId" = $1 AND n."userId" = $2 AND n."kind" = 'skill' AND n."scope" = 'me' AND n."status" = 'proposed' ORDER BY n."changedAt" DESC, n."id" LIMIT 50`, who.orgId, who.userId)
  if (rows.length === 0) return []
  const all = await skillsFor(q, who)
  const tools = new Map<string, readonly string[] | null>()
  for (const id of new Set(rows.flatMap((n) => (n.coworkerId ? [n.coworkerId] : [])))) tools.set(id, (await coworkerFor(q, who, id))?.tools ?? null)
  return rows.map((n) => {
    const now = all.find((s) => s.name.toLowerCase() === n.topic.toLowerCase()) ?? null
    const made = { name: n.topic, useWhen: n.useWhen ?? '', steps: n.text }
    return {
      id: n.id, ...made, says: n.says ?? [], why: n.why, fromOutside: n.fromOutside, jobId: n.jobId, learnedFrom: n.jobAt && `Learned from ${n.shown ? 'what you showed on' : 'the job of'} ${stamp(n.jobAt).slice(0, 10)}`,
      replaces: now?.from ?? null, changed: now ? changedLines(now.steps, n.text) : [], lost: now && rulesLost(now.steps, n.text), muchShorter: now !== null && lostTooMuch(now.steps, n.text), hints: [...cleanResult(n.text).found.slice(0, 2).map((l) => `Forge leaves this line out, because it is written like a trick: “${l.slice(0, 200)}”`), ...hints(made, { was: now, lacks: lacking(tools.get(n.coworkerId ?? '') ?? null) })],
    }
  })
}
