/**
 * Memory looks again while a coworker works (C14, AZ6): the note about a supplier matters when that name turns up in a file
 * at step nine. Code matches a note's name or phrases with what was just read and where, so what was learned about a site
 * comes up on that site (C12). At most three notes in a job, one of them from outside text. They come as
 * one line in the talk, stored at a fixed place like a message, so a second run reads the same.
 */
import { randomUUID } from 'node:crypto'

import type { Query } from './db'
import { labelRank } from './labels'
import { heard, subjectOf } from './memory-pick'
import { storeParts } from './memory-moment'
import { leadsOut } from './memory-rules'
import { liveNotes, noteLine, type StartingJob } from './memory-start'
import { isCommon } from './memory-trace'
import { usedBy } from './memory-used'
import { areaNow, TOO_WRONG } from './notes'

const MOST_IN_JOB = 3
const READ_CHARS = 8000
/** These hand on what was remembered or planned: nothing new stands in them. */
export const NOT_THESE = ['memory', 'knowledge', 'skills', 'results', 'plan', 'team', 'person', 'schedules']

/** For a job `j`, with NOT_THESE as $4: something was read since memory last looked. */
export const READ_SOMETHING = `EXISTS (SELECT 1 FROM "CoworkerAction" a WHERE a."organizationId" = j."organizationId" AND a."jobId" = j."id" AND a."status" = 'done' AND a."risk" = 'R' AND NOT a."tool" = ANY($4::text[]) AND a."finishedAt" > COALESCE(j."memoryAt", j."createdAt"))`

const stringsIn = (v: unknown): string[] => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(stringsIn) : typeof v === 'object' && v !== null ? Object.values(v).flatMap(stringsIn) : [])
/** One everyday word is no sign: a note called "Rate" would come up in every file. */
const tells = (phrase: string): boolean => { const w = subjectOf(phrase); return w.length >= 2 || (w.length === 1 && w[0]!.length >= 4 && !isCommon(w[0]!)) }

/** All its words in one line or sentence. Spread over ten pages, they say nothing. */
const together = (phrase: string, text: string): boolean => heard([phrase], text) !== null && text.split(/\n+|(?<=[.!?।;])\s+/).some((line) => heard([phrase], line.slice(0, 600)) !== null)

/** Before the coworker's next turn, with the job locked. Says nothing for a job on a model outside. */
export async function lookAgain(q: Query, orgId: string, jobId: string, now: Date): Promise<void> {
  const [job] = await q<StartingJob & { memoryAt: Date | null; createdAt: Date; own: boolean | null; had: number }>(
    `SELECT j.*, (SELECT m."isPrivate" FROM "CoworkerModel" m WHERE m."id" = j."modelId" AND m."organizationId" IN ($1, '*') ORDER BY (m."organizationId" = $1) DESC LIMIT 1) AND j."checkId" IS NULL AS own,
       (SELECT count(*)::int FROM "CoworkerNoteUse" u WHERE u."organizationId" = $1 AND u."jobId" = j."id" AND u."why" = 'read') AS had FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."id" = $2`, orgId, jobId)
  if (!job?.own || job.had >= MOST_IN_JOB) return
  const read = await q<{ args: unknown; result: unknown; at: Date }>(
    `SELECT "args", "result", "finishedAt" AS at FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "status" = 'done' AND "risk" = 'R' AND NOT "tool" = ANY($3::text[]) AND "finishedAt" > $4::timestamptz ORDER BY "finishedAt", "id" LIMIT 20`,
    orgId, jobId, NOT_THESE, (job.memoryAt ?? job.createdAt).toISOString())
  if (read.length === 0) return
  await q(`UPDATE "CoworkerJob" SET "memoryAt" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = $2`, orgId, jobId, read.at(-1)!.at.toISOString())
  const texts = read.map((r) => stringsIn([r.args, r.result]).join('\n').slice(0, READ_CHARS))
  const had = new Set((await q<{ id: string }>(`SELECT "noteId" AS id FROM "CoworkerNoteUse" WHERE "organizationId" = $1 AND "jobId" = $2`, orgId, jobId)).map((r) => r.id))
  // A page must not be able to bring up the person's private life.
  const fits = (await liveNotes(q, job, now, true)).filter((n) => !had.has(n.id) && !n.always && n.wrong < TOO_WRONG && n.jobId !== jobId && areaNow(n) !== 'personal')
  const come = fits.filter((n) => [n.topic, ...n.phrases].filter(tells).some((p) => texts.some((x) => together(p, x))))
  const found = come.filter((n, i) => !n.fromOutside || come.findIndex((x) => x.fromOutside) === i).slice(0, MOST_IN_JOB - job.had)
  if (found.length === 0) return
  await usedBy(q, orgId, jobId, found.map((n) => ({ id: n.id, why: 'read' as const })), 'start', now)
  await q(`INSERT INTO "CoworkerMessage" ("id","organizationId","jobId","role","text","turn","createdAt","news","extra") VALUES ($1,$2,$3,'news',$4,NULL,$5::timestamptz,'{"step":null,"state":"done"}'::jsonb,$6)`,
    randomUUID(), orgId, jobId, 'What you just read touches something that is remembered.', now.toISOString(), storeParts({ notes: found.map((n) => noteLine(n, job.userId)).join('\n') }))
  await q(`UPDATE "CoworkerJob" SET "label" = GREATEST("label", $3::smallint), "sawOutsideText" = "sawOutsideText" OR $4::boolean WHERE "organizationId" = $1 AND "id" = $2`, orgId, jobId, labelRank('private'), found.some((n) => leadsOut(n, job.userId)))
}
