/**
 * After a job the person corrected, or did well and has done before, Forge asks once: keep this way of working? Found by
 * code, no model is asked. Only when the person says yes does a coworker write it down, and that text waits for them
 * again before it is used. What was refused once is not offered again.
 */
import { isCorrection } from './correction'
import type { CoworkerDb, Query } from './db'
import { makeOffer, type OfferKind, type Taker } from './offers'
import type { Person } from './passkeys'
import { planAfter, type Plan } from './plan'
import { cutText } from './record'
import { alike } from './skill-check'
import { meanings } from './skill-words'
import { skillsFor } from './skills'
import { MAX_GOAL, startJob } from './start'
import { nameJob } from './title'
import { asData } from './words'

const DAY = 86_400_000
/** The person may still be reading or writing. */
const REST_MS = 60 * 60_000
const NOT_OLDER_DAYS = 3
/** Less than this is not a way of working. */
const REAL_STEPS = 6
/** Two requests are the same kind of work when this much of the shorter one stands in the other. */
const SAME_KIND = 0.7
const BACK_DAYS = 60
const AT_ONCE = 50
/** Not steps of the work itself. */
const ASIDE = ['plan', 'results', 'skills', 'memory', 'person', 'standing', 'team', 'tools']

const thanks = (t: string): boolean => /^(?:thanks|thank you|great|perfect|excellent|very good|well done|बहुत अच्छा|बढ़िया|शाबाश|bahut (?:accha|badhiya)|badhiya)\b/iu.test(t.trim()) && !isCorrection(t)

interface Done { id: string; organizationId: string; userId: string; coworkerId: string; goal: string; sawOutsideText: boolean; label: number; method: string | null }
type Because = 'corrected' | 'thanked' | 'done-before'

/** Every hour. How many cards were made. */
export async function learnFrom(db: CoworkerDb, now: Date, stillHere?: (q: Query, orgId: string, userId: string) => Promise<boolean>): Promise<number> {
  let made = 0
  for (let n = 0; n < AT_ONCE; n++) {
    const did = await db.tx(async (q): Promise<boolean | null> => {
      const [job] = await q<Done>(
        `SELECT "id","organizationId","userId","coworkerId","goal","sawOutsideText","label","method" FROM "CoworkerJob" WHERE "learnedAt" IS NULL AND "status" = 'done' AND "outcome" IS DISTINCT FROM 'partly' AND "mode" IS NULL AND "parentJobId" IS NULL AND "scheduleId" IS NULL AND ("standing"->>'kind') IS DISTINCT FROM 'learn'
           AND "updatedAt" <= $1::timestamptz AND "updatedAt" > $2::timestamptz ORDER BY "updatedAt", "id" LIMIT 1 FOR UPDATE SKIP LOCKED`, new Date(now.getTime() - REST_MS).toISOString(), new Date(now.getTime() - NOT_OLDER_DAYS * DAY).toISOString())
      if (!job) return null
      await q(`UPDATE "CoworkerJob" SET "learnedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = $2`, job.organizationId, job.id, now.toISOString())
      if (stillHere && !(await stillHere(q, job.organizationId, job.userId))) return false
      return offerFor(q, job, now)
    })
    if (did === null) break
    if (did) made += 1
  }
  return made
}

async function offerFor(q: Query, job: Done, now: Date): Promise<boolean> {
  const who: Person = { orgId: job.organizationId, userId: job.userId }
  const said = (await q<{ text: string }>(`SELECT "text" FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" = $2 AND "role" = 'person' ORDER BY "seq" LIMIT 200`, who.orgId, job.id)).map((m) => m.text)
  const correction = said.filter(isCorrection).at(-1) ?? null
  const steps = await q(`SELECT 1 AS x FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "status" = 'done' AND NOT "tool" = ANY($3::text[]) LIMIT ${REAL_STEPS}`, who.orgId, job.id, ASIDE)
  const used = await usedSkill(q, who, job.id)
  // It wrote one down in the talk already.
  if ((await q(`SELECT 1 AS x FROM "CoworkerNote" WHERE "organizationId" = $1 AND "jobId" = $2 AND "kind" = 'skill' LIMIT 1`, who.orgId, job.id)).length > 0) return false
  const because = await reason(q, who, job, { correction, said, real: steps.length >= REAL_STEPS, had: used !== null }, now)
  if (!because) return false
  const [kind, source]: [OfferKind, string] = because === 'corrected' && used ? ['skill-change', `change:${used.skillId}`] : ['skill', `job:${job.id}`]
  if (kind === 'skill' && (await refusedBefore(q, who, job.goal))) return false
  const r = await makeOffer(q, who, {
    kind, source, jobId: job.id, coworkerId: job.coworkerId, fromOutside: job.sawOutsideText, label: job.label,
    title: kind === 'skill-change' ? `Work your correction into "${used!.name}"?` : 'Keep how this was done?',
    why: because === 'corrected' ? `You corrected it: "${cutText(correction!.replace(/\s+/g, ' '), 200)}". Next time it is done that way from the start.` : because === 'thanked' ? 'You were happy with it. Next time it is done the same way.' : 'You have asked for this kind of work before. Next time it is done the same way.',
    body: { goal: cutText(job.goal.replace(/\s+/g, ' '), 300), because, ...(kind === 'skill-change' ? { skillId: used!.skillId, skill: used!.name } : {}) },
  }, now)
  return r.ok
}

async function usedSkill(q: Query, who: Person, jobId: string): Promise<{ skillId: string; name: string; steps: string } | null> {
  const used = await q<{ skillId: string }>(`SELECT "skillId" FROM "CoworkerSkillUse" WHERE "organizationId" = $1 AND "jobId" = $2 AND "userId" = $3 AND "how" IN ('read','chosen') ORDER BY ("how" = 'chosen') DESC, "at" DESC, "skillId"`, who.orgId, jobId, who.userId)
  if (used.length === 0) return null
  const all = await skillsFor(q, who)
  return used.map((u) => all.find((s) => s.skillId === u.skillId)).find((s) => s !== undefined) ?? null
}

async function reason(q: Query, who: Person, job: Done, how: { correction: string | null; said: readonly string[]; real: boolean; had: boolean }, now: Date): Promise<Because | null> {
  if (how.correction) return how.real || how.had ? 'corrected' : null
  // It went well with a skill: there is nothing new to write down.
  if (!how.real || how.had || job.method !== null) return null
  if (how.said.some(thanks)) return 'thanked'
  const before = await q<{ goal: string }>(`SELECT "goal" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" <> $3 AND "parentJobId" IS NULL AND "scheduleId" IS NULL AND "mode" IS NULL AND "status" = 'done' AND "createdAt" > $4::timestamptz ORDER BY "createdAt" DESC LIMIT 200`, who.orgId, who.userId, job.id, new Date(now.getTime() - BACK_DAYS * DAY).toISOString())
  return before.some((b) => sameKind(b.goal, job.goal)) ? 'done-before' : null
}

/** Only the beginning says what is wanted. Two or three words are too few to tell. */
const head = (goal: string): string => goal.replace(/\s+/g, ' ').trim().slice(0, 300)
export const sameKind = (a: string, b: string): boolean => Math.min(new Set(meanings(head(a))).size, new Set(meanings(head(b))).size) >= 3 && alike(head(a), head(b)) >= SAME_KIND

/** This kind of work is on a card now, or the person said no to it once: never again. */
async function refusedBefore(q: Query, who: Person, goal: string): Promise<boolean> {
  const rows = await q<{ goal: string }>(`SELECT "body"->>'goal' AS "goal" FROM "CoworkerOffer" WHERE "organizationId" = $1 AND "userId" = $2 AND "kind" = 'skill' AND "status" IN ('open','no') AND "body"->>'goal' IS NOT NULL ORDER BY "createdAt" DESC LIMIT 300`, who.orgId, who.userId)
  return rows.some((r) => sameKind(r.goal, goal))
}

const MOST_STEPS = 40
/** What the coworker that writes it down is given: the request, the plan, the steps as Forge recorded them, the corrections. */
async function record(q: Query, who: Person, jobId: string): Promise<{ asked: string; plan: string[]; steps: string[]; corrections: string[] } | null> {
  const [job] = await q<{ goal: string }>(`SELECT "goal" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3 AND "parentJobId" IS NULL`, who.orgId, jobId, who.userId)
  if (!job) return null
  const acts = await q<{ tool: string; action: string; args: unknown; summary: string }>(`SELECT "tool","action","args","summary" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "status" = 'done' ORDER BY "createdAt", length("requestKey"), "requestKey" LIMIT 400`, who.orgId, jobId)
  const plan = acts.filter((a) => a.tool === 'plan').reduce<Plan | null>((p, a) => planAfter(p, a.action, a.args), null)
  const steps = acts.filter((a) => !ASIDE.includes(a.tool)).map((a) => cutText(`${a.tool}.${a.action}: ${a.summary.replace(/\s+/g, ' ')}`, 100))
  const said = await q<{ text: string }>(`SELECT "text" FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" = $2 AND "role" = 'person' ORDER BY "seq" LIMIT 200`, who.orgId, jobId)
  return {
    asked: cutText(job.goal, 1200), plan: (plan?.steps ?? []).map((s) => cutText(s.what, 120)).slice(0, 20),
    steps: steps.length > MOST_STEPS ? [...steps.slice(0, MOST_STEPS / 2), `… ${steps.length - MOST_STEPS} more …`, ...steps.slice(-MOST_STEPS / 2)] : steps, corrections: said.map((m) => m.text).filter(isCorrection).slice(-5).map((c) => cutText(c, 400)),
  }
}

/** Yes: a coworker writes it down. It can make drafts and nothing else, and what it writes waits for the person. */
export const takeLearn: Taker = async (q, who, o, now) => {
  const [from] = o.jobId ? await q<{ coworkerId: string; modelId: string }>(`SELECT "coworkerId","modelId" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3`, who.orgId, o.jobId, who.userId) : []
  const past = from && (await record(q, who, o.jobId!))
  if (!from || !past) return { ok: false, why: 'not-found' }
  const skillId = typeof o.body.skillId === 'string' ? o.body.skillId : null
  const old = skillId ? (await skillsFor(q, who)).find((s) => s.skillId === skillId) ?? null : null
  if (o.kind === 'skill-change' && !old) return { ok: false, why: 'not-found' }
  const ask = `${old
    ? `Work the person's correction into the skill "${old.name}". Take its whole text, change only what the correction is about, and save it under the same name with skills__save. In "why", say in one line what is new.`
    : 'Write down how the work below is done, so that it can be done the same way again. Save it once with skills__save: numbered steps in plain words, what to look at, in what order, what to check at the end, when to ask. Work the corrections in.'}
Only the method: no names, addresses, amounts or dates of this one job. Where something changes each time, write a blank such as {client}, {last day: date} or {tone: formal | friendly = formal}. Do not do the work itself again. If you do not see skills__save, open the group "skills" with tools__open.`
  const goal = `${ask}\n\nThe work, as Forge recorded it:\n${asData(past)}${old ? `\n\nThe skill as it is now:\n${asData({ name: old.name, useWhen: old.useWhen, steps: old.steps })}` : ''}`
  // Too long together: the record is only a help, and the coworker can read the skill itself.
  const short = `${ask}\n\nWhat the person asked for and corrected:\n${asData({ asked: cutText(past.asked, 600), corrections: past.corrections })}${old ? '\n\nRead the skill first with skills__find and skills__read.' : ''}`
  const r = await startJob(q, who, { goal: goal.length <= MAX_GOAL ? goal : short, coworkerId: from.coworkerId, modelId: from.modelId, notTyped: { label: o.label, fromOutside: o.fromOutside } }, now)
  if (!r.ok) return r
  await q(`UPDATE "CoworkerJob" SET "mode" = 'prepare', "standing" = $3::jsonb, "offered" = '[]'::jsonb WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, r.id, JSON.stringify({ kind: 'learn', jobId: o.jobId, skill: old?.name ?? null }))
  await nameJob(q, who.orgId, r.id, old ? `Mend the skill: ${old.name}` : 'Write down how it was done')
  return r
}
