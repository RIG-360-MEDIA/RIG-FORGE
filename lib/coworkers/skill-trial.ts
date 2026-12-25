/**
 * A skill is tried out before it is used for real: on up to two of the person's own earlier jobs that it should help with.
 * The gate holds back everything that would send, change or keep something. Choosing is tried too: for which earlier
 * requests would it have been offered? The person sees old and new result side by side, then presses "Use it".
 */
import { randomUUID } from 'node:crypto'

import { fillBlanks } from './blanks'
import type { CoworkerDb, Query } from './db'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import { chooseSkills } from './skill-choose'
import { Skills, skillsFor, type Skill, type SkillFailure } from './skills'
import { outcomeOf, type Ended } from './standing-outcome'
import { startJob, type StartFailure } from './start'
import { nameJob } from './title'

const MOST_JOBS = 2
/** Earlier requests looked at for choosing. */
const LOOK_AT = 60
/** Shown on the page. */
const SHOW = 20

export interface Chosen { /** Earlier requests it would have been offered for. */ fits: Array<{ jobId: string; goal: string; first: boolean }>; /** Those done well with another skill where it would now stand first. */ inTheWay: Array<{ jobId: string; goal: string; skill: string }>; lookedAt: number }
interface Pair { was: string; now: string }
interface Draft { id: string; name: string; useWhen: string; steps: string; says: string[]; fromOutside: boolean; theirs: boolean; status: 'kept' | 'proposed' }
interface Past { id: string; goal: string; coworkerId: string; modelId: string; projectId: string | null; answer: string | null }

/** A skill this person may use, or one that waits for their own yes. */
async function draftOf(q: Query, who: Person, noteId: string): Promise<Draft | null> {
  const [n] = await q<{ id: string; topic: string; useWhen: string | null; text: string; says: string[] | null; fromOutside: boolean; theirs: boolean; status: Draft['status'] }>(
    `SELECT "id","topic","useWhen","text","says","fromOutside","userId" IS DISTINCT FROM $2 AS "theirs","status" FROM "CoworkerNote" WHERE "organizationId" = $1 AND "id" = $3 AND "kind" = 'skill' AND (("scope" = 'me' AND "userId" = $2 AND "status" IN ('kept','proposed')) OR ("scope" = 'firm' AND ("status" = 'kept' OR ("status" = 'proposed' AND ("userId" = $2 OR EXISTS (SELECT 1 FROM "User" u WHERE u."id" = $2 AND u."organizationId" = $1 AND u."isActive" AND u."role"::text IN ('ADMIN','SUPER_ADMIN'))))))) `, who.orgId, who.userId, noteId)
  return n ? { id: n.id, name: n.topic, useWhen: n.useWhen ?? '', steps: n.text, says: n.says ?? [], fromOutside: n.fromOutside, theirs: n.theirs, status: n.status } : null
}

const pastJobs = (q: Query, who: Person): Promise<Past[]> => q<Past>(
  `SELECT "id","goal","coworkerId","modelId","projectId","answer" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "userId" = $2 AND "parentJobId" IS NULL AND "status" = 'done' AND "mode" IS NULL AND "scheduleId" IS NULL ORDER BY "createdAt" DESC, "id" LIMIT ${LOOK_AT}`, who.orgId, who.userId)

/** No model: the same choosing as at the start of a real job, with the new text in place of the old one. */
async function choose(q: Query, who: Person, d: Draft, past: readonly Past[]): Promise<Chosen> {
  const all = (await skillsFor(q, who)).filter((s) => s.state !== 'off' && s.name.toLowerCase() !== d.name.toLowerCase())
  const mine = { id: d.id, name: d.name, useWhen: d.useWhen, says: d.says }
  const used = new Map((await q<{ jobId: string; skillId: string }>(`SELECT "jobId","skillId" FROM "CoworkerSkillUse" WHERE "organizationId" = $1 AND "userId" = $2 AND "how" IN ('read','chosen') AND "ended" = 'well'`, who.orgId, who.userId)).map((u) => [u.jobId, u.skillId]))
  const fits: Chosen['fits'] = []
  const inTheWay: Chosen['inTheWay'] = []
  for (const j of past) {
    const best = chooseSkills(j.goal, [mine, ...all.map((s: Skill) => ({ id: s.id, name: s.name, useWhen: s.useWhen, says: s.says }))])
    const at = best.findIndex((b) => b.skill.id === d.id)
    if (at < 0) continue
    fits.push({ jobId: j.id, goal: j.goal.slice(0, 200), first: at === 0 })
    const other = all.find((s) => s.skillId === used.get(j.id))
    if (at === 0 && other) inTheWay.push({ jobId: j.id, goal: j.goal.slice(0, 200), skill: other.name })
  }
  return { fits: fits.slice(0, SHOW), inTheWay: inTheWay.slice(0, SHOW), lookedAt: past.length }
}

export type TrialFault = StartFailure | 'not-found' | 'no-job-fits' | 'has-blanks' | 'already-running'
/** Starts the try-out. `jobIds`: earlier jobs the person picked; without them the newest that fit are taken. */
export async function startTrial(db: CoworkerDb, who: Person, noteId: string, jobIds: readonly string[] | null = null, now = new Date()): Promise<{ ok: true; id: string; jobs: number } | { ok: false; why: TrialFault; chosen?: Chosen }> {
  return db.tx(async (q) => {
    const d = await draftOf(q, who, noteId)
    if (!d) return { ok: false as const, why: 'not-found' as const }
    // With blanks nobody has filled, there is nothing to run. Where all have something usual, that is tried.
    const way = fillBlanks(d.steps, {})
    if (way.missing.length > 0) return { ok: false as const, why: 'has-blanks' as const }
    await q(`SELECT pg_advisory_xact_lock(7205, hashtext($1))::text`, `${who.orgId}\n${who.userId}`)
    const open = await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "userId" = $2 AND "mode" = 'trial' AND NOT "status" IN ('done','failed','stopped') LIMIT 1`, who.orgId, who.userId)
    if (open.length > 0) return { ok: false as const, why: 'already-running' as const }
    const past = await pastJobs(q, who)
    const chosen = await choose(q, who, d, past)
    const picked = jobIds ? past.filter((p) => jobIds.includes(p.id)) : differ(past.filter((p) => chosen.fits.some((f) => f.jobId === p.id && f.first)))
    if (picked.length === 0) return { ok: false as const, why: 'no-job-fits' as const, chosen }
    const id = randomUUID()
    const pairs: Pair[] = []
    for (const p of picked.slice(0, MOST_JOBS)) {
      // Steps somebody else wrote count as outside words: a try-out holds back changes, but it does read.
      const r = await startJob(q, who, { goal: p.goal, coworkerId: p.coworkerId, modelId: p.modelId, projectId: p.projectId, notTyped: { label: 0, fromOutside: d.fromOutside || d.theirs } }, now)
      if (!r.ok) throw new NotStarted(r.why)
      await q(`UPDATE "CoworkerJob" SET "mode" = 'trial', "method" = $3, "standing" = $4::jsonb, "offered" = '[]'::jsonb, "label" = GREATEST("label", (SELECT o."label" FROM "CoworkerJob" o WHERE o."organizationId" = $1 AND o."id" = $5)) WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, r.id, `${d.name}\n${way.text}`, JSON.stringify({ kind: 'trial', trialId: id, jobId: p.id }), p.id)
      await nameJob(q, who.orgId, r.id, `Try out: ${d.name}`)
      // The same files the person gave then, as copies.
      await q(`INSERT INTO "CoworkerFile" ("id","organizationId","userId","jobId","messageId","source","name","type","size","sha256","bytes","text","notes","createdAt","no")
               SELECT gen_random_uuid()::text, "organizationId", "userId", $4, NULL, 'person', "name", "type", "size", "sha256", "bytes", "text", "notes", $5::timestamptz, row_number() OVER (ORDER BY "no")
               FROM "CoworkerFile" WHERE "organizationId" = $1 AND "userId" = $2 AND "jobId" = $3 AND "source" = 'person' AND "messageId" IS NULL AND NOT "fleeting"`, who.orgId, who.userId, p.id, r.id, now.toISOString())
      pairs.push({ was: p.id, now: r.id })
    }
    await q(`INSERT INTO "CoworkerSkillTrial" ("id","organizationId","userId","noteId","pairs","chosen","at") VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::timestamptz)`, id, who.orgId, who.userId, noteId, JSON.stringify(pairs), JSON.stringify(chosen), now.toISOString())
    await appendRecord(q, { orgId: who.orgId, event: 'skill-trial', jobId: pairs[0]!.now, actorId: who.userId, summary: `tried on ${pairs.length} earlier jobs` }, now)
    return { ok: true as const, id, jobs: pairs.length }
  }).catch((e: unknown) => { if (e instanceof NotStarted) return { ok: false as const, why: e.why }; throw e })
}
class NotStarted extends Error { constructor(readonly why: StartFailure) { super(why) } }

/** Two requests with the same words try nothing new. */
const differ = (jobs: readonly Past[]): Past[] => [...new Map(jobs.map((j) => [j.goal.replace(/\s+/g, ' ').trim().toLowerCase(), j] as const)).values()]

export interface TrialRun { goal: string; wasJobId: string; jobId: string; oldAnswer: string | null; newAnswer: string | null; ended: 'running' | 'worked' | 'not-finished'; /** What it would have sent or changed. */ held: string[] }
export interface TrialView { id: string; at: Date; state: 'running' | 'worked' | 'not-finished'; runs: TrialRun[]; chosen: Chosen }

/** The newest try-out of exactly this text. */
export async function trialOf(q: Query, who: Person, noteId: string): Promise<TrialView | null> {
  const [t] = await q<{ id: string; pairs: Pair[]; chosen: Chosen; at: Date }>(`SELECT "id","pairs","chosen","at" FROM "CoworkerSkillTrial" WHERE "organizationId" = $1 AND "userId" = $2 AND "noteId" = $3 ORDER BY "at" DESC, "id" LIMIT 1`, who.orgId, who.userId, noteId)
  if (!t) return null
  const ids = t.pairs.flatMap((p) => [p.was, p.now])
  const jobs = new Map((await q<Ended & { id: string; goal: string; answer: string | null }>(`SELECT "id","goal","answer","status","statusReason","outcome" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = ANY($3::text[])`, who.orgId, who.userId, ids)).map((j) => [j.id, j]))
  const held = await q<{ root: string; summary: string }>(
    `WITH RECURSIVE family AS (SELECT "id", "id" AS root FROM "CoworkerJob" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = ANY($3::text[]) UNION SELECT c."id", f.root FROM "CoworkerJob" c JOIN family f ON c."parentJobId" = f."id" WHERE c."organizationId" = $1)
     SELECT f.root, a."summary" FROM "CoworkerAction" a JOIN family f ON f."id" = a."jobId" WHERE a."organizationId" = $1 AND a."status" = 'refused' AND a."reason" = 'only-a-trial' ORDER BY a."createdAt", length(a."requestKey"), a."requestKey" LIMIT 100`, who.orgId, who.userId, t.pairs.map((p) => p.now))
  const runs = t.pairs.map((p): TrialRun => {
    const [was, now] = [jobs.get(p.was), jobs.get(p.now)]
    const end = now ? outcomeOf(now) : 'failed'
    return { goal: was?.goal ?? now?.goal ?? '', wasJobId: p.was, jobId: p.now, oldAnswer: was?.answer ?? null, newAnswer: now?.answer ?? null, ended: end === null ? 'running' : end === 'worked' ? 'worked' : 'not-finished', held: held.filter((h) => h.root === p.now).map((h) => h.summary) }
  })
  return { id: t.id, at: t.at, state: runs.some((r) => r.ended === 'running') ? 'running' : runs.every((r) => r.ended === 'worked') ? 'worked' : 'not-finished', runs, chosen: t.chosen }
}

export type UseFault = SkillFailure | 'not-tried-yet' | 'trial-is-running' | 'trial-did-not-work'
/** "Use it": only after a try-out of this very text that worked, or when the person says "use it anyway". */
export async function useSkill(db: CoworkerDb, who: Person, noteId: string, seen: string, anyway: boolean, now: () => number = Date.now): Promise<{ ok: true; id: string } | { ok: false; why: UseFault }> {
  const t = await db.tx((q) => trialOf(q, who, noteId))
  if (!anyway && t?.state !== 'worked') return { ok: false, why: !t ? 'not-tried-yet' : t.state === 'running' ? 'trial-is-running' : 'trial-did-not-work' }
  const r = await new Skills({ db, now }).own.answer(who, noteId, true, seen)
  return r.ok ? { ok: true, id: r.id } : r
}
