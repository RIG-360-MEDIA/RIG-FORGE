/**
 * A good job done again with new values. The person is asked for every value that belonged to that one time; the way of
 * working stays. Nothing of the first job goes along: no answer, no files, no facts, and a word of the first client that
 * is still there stops the start.
 */
import { blanksOf, fitted, type Blank } from './blanks'
import type { Query } from './db'
import type { Person } from './passkeys'
import { planAfter, type Plan } from './plan'
import { appendRecord } from './record'
import { leftOver, putIn, valuesIn, type Value, type ValueKind } from './repeat-values'
import { skillsFor } from './skills'
import { MAX_GOAL, projectsOf, startJob, type StartFailure } from './start'

interface First { id: string; goal: string; coworkerId: string; modelId: string; strongModelId: string | null; projectId: string | null; skillId: string | null; planFirst: string | null; ownPlan: boolean; createdAt: Date; label: number; sawOutsideText: boolean }
/** What belongs in a field. `choices`: only these for a blank of a skill; for a project or a person they are only offered. */
export interface RepeatField extends Omit<Blank, 'name'> { was: string }
export interface RepeatForm { goal: string; values: Value[]; /** The same fields in the same order: what kind each is, choices, and what is usual. */ fields: RepeatField[]; projectId: string | null; project: string | null; skill: string | null; /** How many files the person gave then. They are not taken over. */ files: number }
const MAX_VALUE = 500
const MOST_OFFERED = 200

/** A date stays a date and an amount an amount. "Q-184" is a number to people, but any word may follow it. */
function fieldOf(v: Value, known: { projects: readonly string[]; people: readonly string[] }): RepeatField {
  const kind = v.kind === 'date' ? 'date' : v.kind === 'amount' ? 'amount' : v.kind === 'number' && fitted({ kind: 'number', choices: [] }, v.was) !== null ? 'number' : 'text'
  return { was: v.was, kind, choices: v.kind === 'project' ? known.projects.slice(0, MOST_OFFERED) : v.kind === 'person' ? known.people.slice(0, MOST_OFFERED) : [], value: null }
}

const firstJob = async (q: Query, who: Person, jobId: string): Promise<First | null> => (await q<First>(
  `SELECT "id","goal","coworkerId","modelId","strongModelId","projectId","skillId","planFirst","ownPlan","createdAt","label","sawOutsideText" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3 AND "parentJobId" IS NULL AND "status" = 'done' AND "mode" IS NULL`, who.orgId, jobId, who.userId))[0] ?? null

const knownNames = async (q: Query, who: Person): Promise<{ projects: string[]; people: string[] }> => {
  const people = await q<{ name: string }>(`SELECT "name" FROM "User" WHERE "organizationId" = $1 ORDER BY "name" LIMIT 2000`, who.orgId)
  return { projects: (await projectsOf(q, who)).map((p) => p.name), people: people.map((p) => p.name) }
}

/** The person's own skill or the firm's may have a newer version since: the newest counts. */
async function skillOf(q: Query, who: Person, first: First): Promise<{ id: string; name: string; blanks: Blank[] } | null> {
  if (!first.skillId || first.skillId.startsWith('shown:')) return null
  const [v] = await q<{ skillId: string }>(`SELECT "skillId" FROM "CoworkerSkillVersion" WHERE "organizationId" = $1 AND "noteId" = $2 LIMIT 1`, who.orgId, first.skillId)
  const s = (await skillsFor(q, who)).find((x) => x.id === first.skillId || (v !== undefined && x.skillId === v.skillId))
  return s ? { id: s.id, name: s.name, blanks: blanksOf(s.steps) } : null
}

/** What the page asks. null: not theirs, or not a finished job. */
export async function repeatForm(q: Query, who: Person, jobId: string): Promise<RepeatForm | null> {
  const first = await firstJob(q, who, jobId)
  if (!first) return null
  const known = await knownNames(q, who)
  const skill = await skillOf(q, who, first)
  const files = await q(`SELECT 1 AS x FROM "CoworkerFile" WHERE "organizationId" = $1 AND "jobId" = $2 AND "source" = 'person'`, who.orgId, jobId)
  const [project] = first.projectId ? await projectsOf(q, who, first.projectId) : []
  const values = valuesIn(first.goal, first.createdAt, known)
  return {
    goal: first.goal, values: [...values, ...(skill?.blanks ?? []).map((b): Value => ({ kind: 'blank', was: b.name }))],
    fields: [...values.map((v) => fieldOf(v, known)), ...(skill?.blanks ?? []).map(({ name, ...b }): RepeatField => ({ was: name, ...b }))],
    projectId: project?.id ?? null, project: project?.name ?? null, skill: skill?.name ?? null, files: files.length,
  }
}

export interface RepeatInput { /** Every value of the form; the same word again when it stays. More may be marked by the person. */ values: ReadonlyArray<{ was: string; now: string }>; projectId?: string | null; files?: readonly string[] }
export type RepeatResult = { ok: true; id: string } | { ok: false; why: StartFailure | 'not-found' | 'values-missing' | 'value-does-not-fit' | 'old-value-left'; which?: string[] }

/** Call inside a transaction; take it back if this says no after `files-not-found`. */
export async function repeatJob(q: Query, who: Person, jobId: string, a: RepeatInput, now: Date): Promise<RepeatResult> {
  const form = await repeatForm(q, who, jobId)
  const first = form && (await firstJob(q, who, jobId))
  if (!form || !first) return { ok: false, why: 'not-found' }
  const answered = new Map(a.values.map((v) => [v.was.toLowerCase(), v.now.replace(/\s+/g, ' ').trim().slice(0, MAX_VALUE)] as const))
  const missing = form.fields.filter((f) => !answered.get(f.was.toLowerCase()) && f.value === null).map((f) => f.was)
  if (missing.length > 0) return { ok: false, why: 'values-missing', which: missing }
  const wrong = form.fields.filter((f) => { const v = answered.get(f.was.toLowerCase()); return v && v.toLowerCase() !== f.was.toLowerCase() && fitted(f, v) === null }).map((f) => f.was)
  if (wrong.length > 0) return { ok: false, why: 'value-does-not-fit', which: wrong }
  const marked = a.values.filter((v) => v.was.trim().length > 1 && v.now.trim() !== '' && !form.values.some((f) => f.was.toLowerCase() === v.was.toLowerCase())).map((v): Value => ({ kind: 'words', was: v.was.trim() }))
  const pairs = [...form.values, ...marked].map((v) => ({ kind: v.kind, was: v.was, now: answered.get(v.was.toLowerCase()) ?? '' }))
  const words = pairs.filter((p) => p.kind !== 'blank')
  const goal = putIn(form.goal, words).slice(0, MAX_GOAL)
  const old = leftOver(goal, words)
  if (old.length > 0) return { ok: false, why: 'old-value-left', which: old }
  const skill = await skillOf(q, who, first)
  const r = await startJob(q, who, {
    goal, coworkerId: first.coworkerId, modelId: first.modelId, strongModelId: first.strongModelId, projectId: a.projectId === undefined ? form.projectId : a.projectId, skillId: skill?.id ?? null, files: a.files ?? [], planFirst: first.planFirst !== null && !first.ownPlan,
    blanks: Object.fromEntries(pairs.filter((p) => p.kind === 'blank').map((p) => [p.was, p.now])),
  }, now)
  if (!r.ok) return r
  const steps = skill ? [] : await planSteps(q, who, first, words, goal)
  // The plan was written by a coworker while it read things, so the new job is as careful as the first one was.
  if (steps.length > 0) await q(`UPDATE "CoworkerJob" SET "method" = $3, "label" = GREATEST("label", $4::smallint), "sawOutsideText" = "sawOutsideText" OR $5::boolean WHERE "organizationId" = $1 AND "id" = $2`,
    who.orgId, r.id, `This kind of work went well in these steps. Names and figures in it are left out on purpose:\n${steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`, first.label, first.sawOutsideText)
  await appendRecord(q, { orgId: who.orgId, event: 'job-repeated', jobId: r.id, actorId: who.userId, summary: `the same as ${jobId} with ${pairs.length} values` }, now)
  return r
}

/** The steps of the first plan. Every value of that one time is replaced, and what is left of its kind is taken out. */
async function planSteps(q: Query, who: Person, first: First, words: ReadonlyArray<{ kind: ValueKind; was: string; now: string }>, goal: string): Promise<string[]> {
  const acts = await q<{ action: string; args: unknown }>(`SELECT "action","args" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "tool" = 'plan' AND "status" = 'done' ORDER BY "createdAt", length("requestKey"), "requestKey" LIMIT 400`, who.orgId, first.id)
  const plan = acts.reduce<Plan | null>((p, a) => planAfter(p, a.action, a.args), null)
  const known = await knownNames(q, who)
  return (plan?.steps ?? []).filter((s) => s.state !== 'not-possible').map((s) => {
    const text = putIn(s.check ? `${s.what} (check: ${s.check})` : s.what, words)
    const mine = valuesIn(text, first.createdAt, known).filter((v) => !goal.toLowerCase().includes(v.was.toLowerCase())).map((v) => ({ ...v, now: '…' }))
    const clean = putIn(text, mine)
    return putIn(clean, leftOver(clean, words).map((w) => ({ was: w, now: '…' })))
  }).filter((s) => /\p{L}{3}/u.test(s))
}
