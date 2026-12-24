/**
 * Files that belong to a repeating job and go with each run: the price list, a form, last year's report. A run gets copies,
 * so a file that is changed later never changes what an earlier run read or sent.
 */
import { createHash, randomUUID } from 'node:crypto'

import type { Query } from './db'
import { cleanName, typeOf, type FileProblem } from './files'
import { HELD } from './keep'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import { OPEN } from './start'

export const SCHEDULE_FILES = { many: 5, bytes: 20 * 1024 * 1024, /** Runs that keep their copies. */ keptRuns: 10 } as const
export interface ScheduleFile { id: string; name: string; type: string; size: number; at: Date }
export type ScheduleFileFault = FileProblem | 'not-found'

const COLUMNS = '"id","name","type","size","at"'
/** Only a job has files: reminders before a deadline and watches have no use for them. */
const own = async (q: Query, who: Person, id: string): Promise<boolean> =>
  (await q(`SELECT 1 AS x FROM "CoworkerSchedule" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3 AND "kind" = 'job' AND "status" <> 'ended' FOR UPDATE`, who.orgId, who.userId, id)).length === 1

/** The same name takes the place of the old file. Changes nothing when it does not fit. */
export async function putScheduleFile(q: Query, who: Person, scheduleId: string, name: string, bytes: Buffer, now: Date): Promise<{ ok: true; file: ScheduleFile } | { ok: false; why: ScheduleFileFault }> {
  const t = typeOf(name, bytes)
  if ('why' in t) return { ok: false, why: t.why }
  if (!(await own(q, who, scheduleId))) return { ok: false, why: 'not-found' }
  const file: ScheduleFile = { id: randomUUID(), name: cleanName(name, t.type), type: t.type, size: bytes.length, at: now }
  const [have] = await q<{ n: number; size: number }>(`SELECT count(*)::int AS "n", COALESCE(sum("size"), 0)::int AS "size" FROM "CoworkerScheduleFile" WHERE "organizationId" = $1 AND "scheduleId" = $2 AND lower("name") <> lower($3)`, who.orgId, scheduleId, file.name)
  if (have!.n >= SCHEDULE_FILES.many) return { ok: false, why: 'too-many-files' }
  if (have!.size + file.size > SCHEDULE_FILES.bytes) return { ok: false, why: 'too-big' }
  await q(`DELETE FROM "CoworkerScheduleFile" WHERE "organizationId" = $1 AND "scheduleId" = $2 AND lower("name") = lower($3)`, who.orgId, scheduleId, file.name)
  await q(`INSERT INTO "CoworkerScheduleFile" ("id","organizationId","userId","scheduleId","name","type","size","sha256","bytes","at") VALUES ($1,$2,$3,$4,$5,$6,$7::int,$8,$9,$10::timestamptz)`,
    file.id, who.orgId, who.userId, scheduleId, file.name, file.type, file.size, createHash('sha256').update(bytes).digest('hex'), bytes, now.toISOString())
  await appendRecord(q, { orgId: who.orgId, event: 'schedule-file-added', jobId: null, actorId: who.userId, summary: `${file.type}, ${file.size} bytes` }, now)
  return { ok: true, file }
}

/** Files the person just uploaded, or that stand in one of their own talks. The caller takes everything back when one does not fit. */
export async function keepWithSchedule(q: Query, who: Person, scheduleId: string, fileIds: readonly string[], now: Date): Promise<{ ok: true; files: ScheduleFile[] } | { ok: false; why: ScheduleFileFault }> {
  const files: ScheduleFile[] = []
  for (const id of new Set(fileIds)) {
    const [f] = await q<{ name: string; bytes: Buffer }>(`SELECT "name","bytes" FROM "CoworkerFile" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3 AND octet_length("bytes") > 0`, who.orgId, who.userId, id)
    if (!f) return { ok: false, why: 'not-found' }
    const r = await putScheduleFile(q, who, scheduleId, f.name, Buffer.from(f.bytes), now)
    if (!r.ok) return r
    files.push(r.file)
  }
  return { ok: true, files }
}

export async function dropScheduleFile(q: Query, who: Person, scheduleId: string, id: string): Promise<boolean> {
  return (await own(q, who, scheduleId)) && (await q(`DELETE FROM "CoworkerScheduleFile" WHERE "organizationId" = $1 AND "scheduleId" = $2 AND "id" = $3 RETURNING "id"`, who.orgId, scheduleId, id)).length === 1
}

export const scheduleFiles = (q: Query, who: Person, scheduleId: string): Promise<ScheduleFile[]> =>
  q<ScheduleFile>(`SELECT ${COLUMNS} FROM "CoworkerScheduleFile" WHERE "organizationId" = $1 AND "userId" = $2 AND "scheduleId" = $3 ORDER BY lower("name")`, who.orgId, who.userId, scheduleId)

/** For the person's own download. */
export async function scheduleFileBytes(q: Query, who: Person, id: string): Promise<{ name: string; bytes: Buffer } | null> {
  const [f] = await q<{ name: string; bytes: Buffer }>(`SELECT "name","bytes" FROM "CoworkerScheduleFile" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3`, who.orgId, who.userId, id)
  return f ? { name: f.name, bytes: Buffer.from(f.bytes) } : null
}

/** A colleague goes on with the job of someone who left: a copy of its files goes along. The old ones are for `dropLeftFiles`. */
export const copyScheduleFiles = (q: Query, orgId: string, from: string, to: { userId: string; scheduleId: string }): Promise<unknown> =>
  q(`INSERT INTO "CoworkerScheduleFile" ("id","organizationId","userId","scheduleId","name","type","size","sha256","bytes","at")
     SELECT gen_random_uuid()::text, "organizationId", $3, $4, "name", "type", "size", "sha256", "bytes", "at" FROM "CoworkerScheduleFile" WHERE "organizationId" = $1 AND "scheduleId" = $2`, orgId, from, to.userId, to.scheduleId)
/** Files of jobs whose person left go, unless a colleague can still say yes to the job, or nothing of that person may be deleted now. */
export const dropLeftFiles = (q: Query, orgId: string): Promise<unknown> =>
  q(`DELETE FROM "CoworkerScheduleFile" f USING "CoworkerSchedule" s WHERE f."organizationId" = $1 AND s."organizationId" = $1 AND s."id" = f."scheduleId" AND s."status" = 'ended' AND s."statusReason" = 'person-left'
       AND NOT EXISTS (SELECT 1 FROM "CoworkerHandOver" h WHERE h."organizationId" = $1 AND h."scheduleId" = s."id" AND h."status" = 'offered') AND NOT ${HELD('s')}`, orgId)

/** Call in the step that starts the run: the job begins with its files or not at all. */
export async function giveFiles(q: Query, s: { id: string; organizationId: string; userId: string }, jobId: string, now: Date): Promise<void> {
  const given = await q(
    `INSERT INTO "CoworkerFile" ("id","organizationId","userId","jobId","source","name","type","size","sha256","bytes","createdAt","no","scheduleFile")
     SELECT gen_random_uuid()::text, f."organizationId", f."userId", $4, 'person', f."name", f."type", f."size", f."sha256", f."bytes", $5::timestamptz,
       (SELECT COALESCE(max("no"), 0) FROM "CoworkerFile" WHERE "organizationId" = $1 AND "jobId" = $4) + row_number() OVER (ORDER BY lower(f."name")), f."id"
     FROM "CoworkerScheduleFile" f WHERE f."organizationId" = $1 AND f."userId" = $2 AND f."scheduleId" = $3 RETURNING "id"`, s.organizationId, s.userId, s.id, jobId, now.toISOString())
  if (given.length === 0) return
  // A daily job would else keep the same file hundreds of times.
  await q(
    `UPDATE "CoworkerFile" SET "bytes" = '', "text" = NULL, "fleeting" = true WHERE "organizationId" = $1 AND "scheduleFile" IS NOT NULL AND octet_length("bytes") > 0 AND "jobId" IN (
       SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "scheduleId" = $2 AND "parentJobId" IS NULL AND "id" <> $3 AND NOT "status" = ANY($4::text[]) ORDER BY "createdAt" DESC, "id" DESC OFFSET ${SCHEDULE_FILES.keptRuns - 1})`,
    s.organizationId, s.id, jobId, OPEN)
}
