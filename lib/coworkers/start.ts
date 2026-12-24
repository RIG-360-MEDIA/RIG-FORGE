/** Starting a job. The page and the schedules both come through here, so the same limits hold for both. */
import { randomUUID } from 'node:crypto'

import { fillBlanks } from './blanks'
import { addMessage } from './chat'
import { typedAddresses } from './coverage'
import type { Query } from './db'
import { attach } from './files'
import { rememberKnown } from './gate'
import { LABELS, labelOfTyped, labelRank, strictest, type Label } from './labels'
import { noHidden } from './letters'
import { coworkerFor } from './mates'
import { AUTO, chooseModel } from './model-choice'
import { listModels } from './model-list'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import { shownFor } from './shown'
import { stepWords } from './step-words'
import { partsOf } from './memory-typed'
import { skillFor } from './skills'
import { typedWords } from './typed-words'
import { firstWords } from './title'

export const MAX_GOAL = 8000
const MAX_OPEN_JOBS = 20
const JOB_DAYS = 7
/** For the whole job, helpers included. */
const JOB_STEPS = 200
export const OPEN = ['queued', 'planning', 'working', 'waiting', 'paused']

export type StartFailure = 'no-such-coworker' | 'no-such-model' | 'no-such-project' | 'no-such-skill' | 'blanks-open' | 'blank-does-not-fit' | 'too-many-jobs' | 'empty' | 'too-long' | 'files-not-found'
export type StartResult = { ok: true; id: string } | { ok: false; why: StartFailure; /** The blanks it is about. */ which?: string[] }
export interface StartInput { goal: string; coworkerId: string; /** Empty: the usual one of the coworker, the person or the firm. 'auto': Forge chooses. */ modelId?: string | null; projectId?: string | null; skillId?: string | null; /** What the person filled into the blanks of the skill. */ blanks?: Readonly<Record<string, string>>; /** Something the person showed, to make a skill from. */ shownId?: string | null; files?: readonly string[]; /** Shows the plan and waits for a yes before anything but reading. */ planFirst?: boolean; /** Which parts of the goal were typed, as the page saw it. */ parts?: unknown; /** May be asked when the job is stuck. */ strongModelId?: string | null; turn?: { scheduleId: string; dueAt: Date }; /** A coworker wrote the goal and the person pressed Start: as private and as careful as where it came from, and no address in it counts as typed by the person. */ notTyped?: { label: number; fromOutside: boolean } }

/** Forge's own rule for projects: its people, its lead, and the firm's admins. */
export async function mayWorkOn(q: Query, who: Person, projectId: string): Promise<boolean> {
  return (await projectsOf(q, who, projectId)).length === 1
}
export function projectsOf(q: Query, who: Person, only: string | null = null): Promise<Array<{ id: string; name: string }>> {
  return q(
    `SELECT p."id", p."name" FROM "Project" p JOIN "User" u ON u."id" = $2 AND u."organizationId" = $1 AND u."isActive"
     WHERE p."organizationId" = $1 AND p."isActive" AND ($3::text IS NULL OR p."id" = $3)
       AND (u."role"::text IN ('ADMIN','SUPER_ADMIN') OR p."leadId" = $2 OR EXISTS (SELECT 1 FROM "ProjectMember" m WHERE m."projectId" = p."id" AND m."userId" = $2))
     ORDER BY p."name" LIMIT 300`,
    who.orgId, who.userId, only,
  )
}

/** How strict a job is from its first word on. The picker asks the same, so it never offers what is refused a moment later. */
export const labelAtStart = (goal: string, files: boolean, skill: Label | null): Label => strictest(files ? 'private' : labelOfTyped(goal), skill ?? 'public')

/** A repeating job with files is private from its first word on, like any job that was given files. */
const hasFiles = async (q: Query, orgId: string, scheduleId: string): Promise<boolean> => (await q(`SELECT 1 AS x FROM "CoworkerScheduleFile" WHERE "organizationId" = $1 AND "scheduleId" = $2 LIMIT 1`, orgId, scheduleId)).length > 0

/** Call inside a transaction, and take it back if this says no after `files-not-found`. */
export async function startJob(q: Query, who: Person, input: StartInput & { /** Not the person's own press. */ by?: 'call' | 'mail' }, now: Date): Promise<StartResult> {
  const goal = noHidden(input.goal).trim()
  if (goal === '') return { ok: false, why: 'empty' }
  if (goal.length > MAX_GOAL) return { ok: false, why: 'too-long' }
  const coworker = await coworkerFor(q, who, input.coworkerId)
  if (!coworker) return { ok: false, why: 'no-such-coworker' }
  const files = input.files ?? []
  await q(`SELECT pg_advisory_xact_lock(7205, hashtext($1))::text`, `${who.orgId}\n${who.userId}`)
  const strong = input.strongModelId || null
  // The person is at the screen and can choose again. What was chosen earlier, for a job that starts by itself, falls to the next choice.
  const named = [...(input.modelId && input.modelId !== AUTO && !input.turn && !input.by ? [input.modelId] : []), ...(strong ? [strong] : [])]
  if (named.length > 0) {
    const list = await listModels(q, who)
    if (!named.every((id) => list.some((m) => m.id === id && m.enabled))) return { ok: false, why: 'no-such-model' }
  }
  if (input.projectId && !(await mayWorkOn(q, who, input.projectId))) return { ok: false, why: 'no-such-project' }
  const skill = input.skillId ? await skillFor(q, who, input.skillId) : null
  if (input.skillId && !skill) return { ok: false, why: 'no-such-skill' }
  const way = skill && fillBlanks(skill.steps, input.blanks ?? {})
  if (way && way.missing.length > 0) return { ok: false, why: 'blanks-open' }
  if (way?.wrong) return { ok: false, why: 'blank-does-not-fit', which: way.wrong }
  const shown = input.shownId ? await shownFor(q, who, input.shownId, now) : null
  if (input.shownId && !shown) return { ok: false, why: 'no-such-skill' }
  const open = await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "userId" = $2 AND "parentJobId" IS NULL AND "status" = ANY($3::text[])`, who.orgId, who.userId, OPEN)
  if (open.length >= MAX_OPEN_JOBS) return { ok: false, why: 'too-many-jobs' }
  // An email starts it: from the first question on only a model inside may read it.
  const begins = input.by === 'mail' ? 'private' : strictest(labelAtStart([goal, ...Object.values(input.blanks ?? {})].join('\n'), files.length > 0 || (input.turn !== undefined && (await hasFiles(q, who.orgId, input.turn.scheduleId))), skill?.label ?? null), LABELS[input.notTyped?.label ?? 0] ?? 'private')
  const label = labelRank(begins)
  const model = await chooseModel(q, who, { coworkerId: coworker.id, tools: coworker.tools, label: begins, job: input.modelId, now })
  if (!model.ok) return { ok: false, why: 'no-such-model' }
  const id = randomUUID()
  await q(
    `INSERT INTO "CoworkerJob" ("id","organizationId","userId","coworkerId","goal","status","modelId","createdAt","updatedAt","deadlineAt","label","maxSteps","projectId","scheduleId","dueAt","skillId","method","sawOutsideText","planFirst","strongModelId","title","titleBy","modelBy","modelWhy")
     VALUES ($1,$2,$3,$4,$5,'queued',$6,$7::timestamptz,$7::timestamptz,$8::timestamptz,$9::smallint,$10::int,$11,$12,$13::timestamptz,$14,$15,$16::boolean,$17,$18,$19,'words',$20,$21)`,
    id, who.orgId, who.userId, input.coworkerId, goal, model.modelId, now.toISOString(), new Date(now.getTime() + JOB_DAYS * 86_400_000).toISOString(), label, JOB_STEPS,
    input.projectId ?? null, input.turn?.scheduleId ?? null, input.turn?.dueAt.toISOString() ?? null, skill?.id ?? (shown && `shown:${shown.id}`), skill && way ? `${skill.name}\n${way.text}` : shown && `In ${shown.place}:\n${shown.steps.map((s, i) => `${i + 1}. ${stepWords(s)}`).join('\n')}`, (skill?.fromOutside ?? shown !== null) || (input.notTyped?.fromOutside ?? false), input.planFirst ? 'asked' : null, strong, firstWords(goal), model.by, model.why,
  )
  // Only what comes from the page was typed by the person now. The first words of a repeating job, a watch, a call or an offer were put together by Forge.
  const parts = input.by || input.turn || input.notTyped ? partsOf(goal, [{ from: 0, to: goal.length, how: 'link' }]) : input.parts === undefined ? undefined : partsOf(input.goal, input.parts)
  if (parts !== undefined) await q(`UPDATE "CoworkerJob" SET "goalParts" = $3::jsonb WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, id, JSON.stringify(parts))
  for (const line of model.fell) await addMessage(q, who.orgId, id, 'note', `${line} ${model.name} does this job.`, null, now)
  if (!(await attach(q, who, id, null, files))) return { ok: false, why: 'files-not-found' }
  if (!input.notTyped) await rememberKnown(q, who.orgId, id, [...typedAddresses(goal), ...typedWords(goal)])
  await appendRecord(q, { orgId: who.orgId, event: input.by ? `job-started-by-${input.by}` : input.turn ? 'job-started-by-schedule' : 'job-started', jobId: id, actorId: who.userId, summary: goal }, now)
  return { ok: true, id }
}
