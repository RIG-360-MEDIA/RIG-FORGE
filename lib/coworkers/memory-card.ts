/**
 * A card for each job that ended (M8), written by the program from what is stored, never by the model: what was asked,
 * made, sent, refused, what failed and what is left. From the cards come "where we are" for a project (OB8) and the
 * search in older talks. A page or a mail cannot write itself into it as a fact of ours.
 */
import type { CoworkerDb, Query } from './db'
import { dayOf, showDay } from './memory-dates'
import { memoryOn } from './notes'
import type { Person } from './passkeys'
import { openSteps, planAfter, type Plan } from './plan'
import { LEFT } from './memory-forget'
import { ofThemselves } from './memory-rules'
import { soundOf } from './memory-sound'
import { FINISHED } from './wake'
import { isRecord } from './words'

export interface JobCard {
  goal: string; how: 'done' | 'stopped' | 'failed'; why: string | null
  made: Array<{ id: string; name: string }>; sent: string[]; refused: Array<{ what: string; words: string | null }>; failed: Array<{ what: string; why: string | null }>; left: string[]
  /** Done, and then taken back by the person. */ takenBack?: string[]
  /** What the person typed after the first message, and the last answer, both cut. */
  said: string; answer: string
  /** Started by the clock: many of these look alike, so they rank lower. */
  repeats: boolean
}
const cut = (s: string | null, max: number): string => { const t = (s ?? '').replace(/\s+/g, ' ').trim(); return t.length > max ? `${t.slice(0, max - 1)}…` : t }
const MOST_SOUND = 8000
/** The person took a step back, or put it back again. */
const UNDO = `(m."news" ->> 'undone' = 'true' OR m."news" ->> 'again' = 'true')`

interface Ended { id: string; organizationId: string; userId: string; projectId: string | null; coworkerId: string; goal: string; status: JobCard['how']; statusReason: string | null; answer: string | null; label: number; sawOutsideText: boolean; scheduleId: string | null; updatedAt: Date }

/** A job that reads a document, tries out a skill or looks for better words is no work of the person's. */
const ITS_OWN = ['learn', 'trial', 'wording', 'book']
const FOR_ITSELF = `COALESCE(j."standing"->>'kind', '') IN ('${ITS_OWN.join("','")}')`
export const forItself = (standing: unknown): boolean => isRecord(standing) && ITS_OWN.includes(String(standing.kind))

/** Cards for finished jobs that have none, or went on since. Returns how many. */
export async function makeCards(db: CoworkerDb, most = 50): Promise<number> {
  return db.tx(async (q) => {
    const jobs = await q<Ended>(
      `SELECT j.* FROM "CoworkerJob" j LEFT JOIN "CoworkerJobCard" c ON c."jobId" = j."id" WHERE j."parentJobId" IS NULL AND j."checkId" IS NULL AND NOT ${FOR_ITSELF} AND NOT ${LEFT('j')} AND j."status" = ANY($1::text[]) AND (c."jobId" IS NULL OR c."endedAt" < j."updatedAt" OR EXISTS (SELECT 1 FROM "CoworkerMessage" m WHERE m."organizationId" = j."organizationId" AND m."jobId" = j."id" AND m."role" = 'news' AND ${UNDO} AND m."createdAt" > c."endedAt"))
         AND NOT EXISTS (SELECT 1 FROM "CoworkerForgetJob" f WHERE f."jobId" = j."id") ORDER BY j."updatedAt" LIMIT $2::int FOR UPDATE OF j SKIP LOCKED`, FINISHED, most)
    for (const j of jobs) await writeCard(q, j)
    return jobs.length
  })
}

async function writeCard(q: Query, j: Ended): Promise<void> {
  const card = await cardOf(q, j)
  const words = [card.goal, card.said, card.answer, ...card.made.map((m) => m.name), ...card.sent].join(' ').slice(0, MOST_SOUND)
  await q(
    `INSERT INTO "CoworkerJobCard" ("jobId","organizationId","userId","projectId","coworkerId","card","sound","label","fromOutside","endedAt") VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8::smallint,$9::boolean,
       GREATEST($10::timestamptz, (SELECT max(m."createdAt") FROM "CoworkerMessage" m WHERE m."organizationId" = $2 AND m."jobId" = $1 AND m."role" = 'news' AND ${UNDO})))
     ON CONFLICT ("jobId") DO UPDATE SET "card" = EXCLUDED."card", "sound" = EXCLUDED."sound", "label" = EXCLUDED."label", "fromOutside" = EXCLUDED."fromOutside", "endedAt" = EXCLUDED."endedAt"`,
    j.id, j.organizationId, j.userId, j.projectId, j.coworkerId, JSON.stringify(card), soundOf(words), j.label, j.sawOutsideText, j.updatedAt.toISOString())
}

async function cardOf(q: Query, j: Ended): Promise<JobCard> {
  const tree = (await q<{ id: string }>(`WITH RECURSIVE t AS (SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 UNION SELECT c."id" FROM "CoworkerJob" c JOIN t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1) SELECT "id" FROM t`, j.organizationId, j.id)).map((r) => r.id)
  const made = await q<{ id: string; name: string }>(`SELECT "id","name" FROM "CoworkerFile" WHERE "organizationId" = $1 AND "jobId" = $2 AND "source" = 'coworker' AND NOT "fleeting" ORDER BY "no" LIMIT 20`, j.organizationId, j.id)
  const acts = await q<{ id: string; undoes: string | null; againAt: Date | null; jobId: string; tool: string; action: string; risk: string; status: string; summary: string; reason: string | null; words: string | null; args: unknown }>(
    `SELECT "id","undoes","againAt","jobId","tool","action","risk","status","summary","reason","words","args" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = ANY($2::text[]) AND ("risk" IN ('C','S','X') OR "tool" = 'plan') ORDER BY "createdAt",length("requestKey"),"requestKey" LIMIT 2000`, j.organizationId, tree)
  const said = await q<{ text: string }>(`SELECT "text" FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" = $2 AND "role" = 'person' ORDER BY "seq" DESC LIMIT 10`, j.organizationId, j.id)
  const plan = acts.filter((a) => a.tool === 'plan' && a.jobId === j.id && a.status === 'done').reduce<Plan | null>((p, a) => planAfter(p, a.action, a.args), null)
  // An undo that was itself taken back does not count: the first change stands again.
  const back = new Set(acts.filter((a) => a.undoes && a.status === 'done' && a.againAt === null).map((a) => a.undoes))
  const effects = acts.filter((a) => a.tool !== 'plan' && a.undoes === null && !back.has(a.id))
  return {
    goal: cut(j.goal, 300), how: j.status, why: cut(j.statusReason, 200) || null, made,
    sent: effects.filter((a) => a.status === 'done').slice(0, 10).map((a) => cut(a.summary, 160)),
    refused: effects.filter((a) => a.status === 'rejected').slice(0, 5).map((a) => ({ what: cut(a.summary, 160), words: cut(a.words, 200) || null })),
    failed: effects.filter((a) => a.status === 'failed' || a.status === 'unsure').slice(0, 5).map((a) => ({ what: cut(a.summary, 160), why: cut(a.reason, 120) || null })),
    left: openSteps(plan).slice(0, 5).map((s) => cut(s, 160)), takenBack: acts.filter((a) => a.undoes === null && back.has(a.id)).slice(0, 5).map((a) => cut(a.summary, 160)), said: cut(said.map((m) => m.text).reverse().join(' / '), 1500), answer: cut(j.answer, 1500), repeats: j.scheduleId !== null,
  }
}

const LINES = 6
const ALL_CHARS = 1500
/** "Where we are" in a project: this person's own last jobs there. Fixed with the job like the rest of what it is told. */
export async function whereWeAre(q: Query, job: { id: string; organizationId: string; userId: string; projectId: string | null }): Promise<{ text: string; outside: boolean }> {
  const who: Person = { orgId: job.organizationId, userId: job.userId }
  if (!job.projectId || !(await memoryOn(q, who))) return { text: '', outside: false }
  const rows = await q<{ id: string; status: string; statusReason: string | null; goal: string; updatedAt: Date; card: JobCard | null; sawOutsideText: boolean }>(
    `SELECT j."id", j."status", j."statusReason", j."goal", j."updatedAt", j."sawOutsideText", c."card" FROM "CoworkerJob" j LEFT JOIN "CoworkerJobCard" c ON c."jobId" = j."id" AND c."organizationId" = j."organizationId"
     WHERE j."organizationId" = $1 AND j."userId" = $2 AND j."projectId" = $3 AND j."parentJobId" IS NULL AND j."id" <> $4 AND j."scheduleId" IS NULL AND j."checkId" IS NULL AND NOT ${FOR_ITSELF} ORDER BY j."updatedAt" DESC, j."id" LIMIT ${LINES}`, who.orgId, who.userId, job.projectId, job.id)
  const lines: string[] = []
  let outside = false
  for (const r of rows) {
    const line = projectLine(r)
    if (ofThemselves(`${r.goal} ${line}`)) continue
    if (lines.join('\n').length + line.length > ALL_CHARS) break
    lines.push(line)
    outside ||= r.sawOutsideText && r.card !== null && r.card.left.length + r.card.made.length > 0
  }
  return { text: lines.join('\n'), outside }
}
const HOW: Record<string, string> = { done: 'finished', stopped: 'was stopped', failed: 'could not finish', waiting: 'still waits for the person', paused: 'is paused' }
function projectLine(r: { status: string; goal: string; updatedAt: Date; card: JobCard | null }): string {
  const c = FINISHED.includes(r.status) ? r.card : null
  const parts = [`${showDay(dayOf(r.updatedAt))}: "${c?.goal ? cut(c.goal, 120) : cut(r.goal, 120)}" ${HOW[r.status] ?? 'is still going on'}`]
  if (c?.made.length) parts.push(`made ${c.made.slice(0, 4).map((m) => `${m.name} (file ${m.id})`).join(', ')}`)
  if (c?.sent.length) parts.push(`done: ${c.sent.slice(0, 2).map((s) => cut(s, 80)).join('; ')}`)
  if (c?.takenBack?.length) parts.push(`the person took back: ${c.takenBack.slice(0, 2).map((s) => cut(s, 80)).join('; ')}`)
  if (c?.refused.length) parts.push(`the person said no to: ${cut(c.refused[0]!.what, 80)}${c.refused[0]!.words ? ` ("${cut(c.refused[0]!.words, 80)}")` : ''}`)
  if (c?.left.length) parts.push(`left to do: ${c.left.slice(0, 3).map((s) => cut(s, 90)).join('; ')}`)
  return `- ${parts.join(' · ')}`
}
