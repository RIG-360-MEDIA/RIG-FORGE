/**
 * At the start of a job the program puts the few skills that fit before the coworker. What was offered is kept with the
 * job, so a second run reads the same, and so it can be counted later whether it helped.
 */
import type { CoworkerDb, Query } from './db'
import { labelRank } from './labels'
import { offerBooks, type BookOffer } from './library-offer'
import type { Person } from './passkeys'
import { offerRegisters, type RegisterOffer } from './register-offer'
import { chooseSkills, MAX_LOADED } from './skill-choose'
import { forgeSkill, skillsFor, type Skill } from './skills'
import { asData } from './words'

interface Offered { id: string; name: string; useWhen: string; trial: boolean }
interface OfferJob { id: string; organizationId: string; userId: string; goal: string; parentJobId: string | null; scheduleId?: string | null }
interface OfferRow { offered: Offered[] | null; books: BookOffer[] | null; registers: RegisterOffer[] | null; skillId: string | null; method: string | null; label: number; own: boolean | null }

const LINE = 160
const cut = (s: string): string => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > LINE ? `${t.slice(0, LINE - 1)}…` : t }

export function offerNote(offered: readonly Offered[]): string {
  if (offered.length === 0) return ''
  const list = offered.map((o) => ({ id: o.id, name: o.name, useWhen: cut(o.useWhen), ...(o.trial ? { note: 'new, not proven yet' } : {}) }))
  return `\n\nWritten ways of working that may fit this job, best first. If one fits, read it with skills__read before you begin and work that way. If none fits, work without one. Never read more than ${MAX_LOADED}.\n${asData(list)}`
}

/** `tools`: what this coworker has. A ready skill it cannot carry out, alone or by asking, is not offered. */
export async function offerSkills(db: CoworkerDb, job: OfferJob, tools: readonly string[], now: Date): Promise<string> {
  return db.tx(async (q) => {
    const [j] = await q<OfferRow>(
      `SELECT j."offered", j."books", j."registers", j."skillId", j."method", j."label", (SELECT m."isPrivate" FROM "CoworkerModel" m WHERE m."id" = j."modelId" AND m."organizationId" IN ($1, '*') LIMIT 1) AS own FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."id" = $2 FOR UPDATE`, job.organizationId, job.id)
    if (!j) return ''
    const who: Person = { orgId: job.organizationId, userId: job.userId }
    const books = `${await offerBooks(q, who, job.id, requestOf(job), j.offered !== null ? j.books ?? [] : null, tools)}${await offerRegisters(q, who, { id: job.id, scheduleId: job.scheduleId ?? null, label: j.label, own: j.own === true }, requestOf(job), j.offered !== null ? j.registers ?? [] : null, tools)}`
    if (j.offered !== null) return `${offerNote(j.offered)}${books}`
    // The person chose the way of working already: nothing else is put beside it.
    const best = j.method !== null || !tools.includes('skills.read') ? [] : pick(job, await skillsFor(q, who), tools, j)
    const offered = best.map((s): Offered => ({ id: s.id, name: s.name, useWhen: s.useWhen, trial: s.state === 'on-trial' }))
    await q(`UPDATE "CoworkerJob" SET "offered" = $3::jsonb, "label" = GREATEST("label", $4::smallint) WHERE "organizationId" = $1 AND "id" = $2`, job.organizationId, job.id, JSON.stringify(offered), Math.max(0, ...best.map((s) => labelRank(s.label))))
    for (const s of best) await noteUse(q, who, job.id, s, 'offered', now)
    if (j.method !== null && j.skillId) await noteChosen(q, who, job.id, j.skillId, now)
    return `${offerNote(offered)}${books}`
  })
}

// A helper's brief goes on with facts from files and pages. Only its first part says what to do.
const requestOf = (job: OfferJob): string => (job.parentJobId ? job.goal.split('\n\n')[0]! : job.goal)

function pick(job: OfferJob, all: readonly Skill[], tools: readonly string[], j: OfferRow): Skill[] {
  const able = all.filter((s) => s.state !== 'off' && (tools.includes('team.ask') || s.uses.every((u) => tools.includes(u))) && (j.own === true || labelRank(s.label) <= j.label))
  const best = chooseSkills(requestOf(job), able).map((c) => c.skill)
  // One unproven skill at a time, or nobody could tell which of them helped.
  const trial = best.find((s) => s.state === 'on-trial')
  return best.filter((s) => s.state !== 'on-trial' || s === trial)
}

type How = 'offered' | 'read' | 'chosen'
/** One row for each job and skill. Reading one that was offered makes it "read"; it never goes back. */
async function noteUse(q: Query, who: Person, jobId: string, s: Pick<Skill, 'id' | 'skillId' | 'from'>, how: How, now: Date): Promise<void> {
  await q(
    `INSERT INTO "CoworkerSkillUse" ("organizationId","jobId","skillId","noteId","userId","how","at") VALUES ($1,$2,$3,$4,$5,$6,$7::timestamptz)
     ON CONFLICT ("organizationId","jobId","skillId") DO UPDATE SET "how" = EXCLUDED."how", "noteId" = EXCLUDED."noteId", "at" = EXCLUDED."at" WHERE "CoworkerSkillUse"."how" = 'offered' AND EXCLUDED."how" <> 'offered'`,
    who.orgId, jobId, s.skillId, s.from === 'forge' ? null : s.id, who.userId, how, now.toISOString())
}
async function noteChosen(q: Query, who: Person, jobId: string, id: string, now: Date): Promise<void> {
  const forge = forgeSkill(id)
  if (forge) return noteUse(q, who, jobId, forge, 'chosen', now)
  // It may have been changed since the job was started, so it is looked up among all versions.
  const [v] = await q<{ skillId: string }>(`SELECT "skillId" FROM "CoworkerSkillVersion" WHERE "organizationId" = $1 AND "noteId" = $2 LIMIT 1`, who.orgId, id)
  if (v) await noteUse(q, who, jobId, { id, skillId: v.skillId, from: 'me' }, 'chosen', now)
}

/** Before a skill is read: are there already as many as help? The one the person chose counts as well. */
export async function mayLoad(q: Query, who: Person, job: { jobId: string }, s: Skill, now: Date): Promise<boolean> {
  if ((await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 FOR UPDATE`, who.orgId, job.jobId)).length === 0) return false
  // The row of the job is held, so calls of one breath are counted one after the other, in whatever order they come.
  const loaded = new Set((await q<{ skillId: string }>(`SELECT "skillId" FROM "CoworkerSkillUse" WHERE "organizationId" = $1 AND "jobId" = $2 AND "how" <> 'offered'`, who.orgId, job.jobId)).map((x) => x.skillId))
  if (!loaded.has(s.skillId) && loaded.size >= MAX_LOADED) return false
  await noteUse(q, who, job.jobId, s, 'read', now)
  return true
}
