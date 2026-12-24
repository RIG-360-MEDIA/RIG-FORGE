/**
 * After the reader: work that must be right and is not goes back to the coworker, once. The job then ends by itself, right
 * or not, and the person sees what the reader said. It can never go in circles: a job is held one time for each answer.
 */
import { randomUUID } from 'node:crypto'

import { unlooked } from './check-things'
import type { Query } from './db'
import type { CheckOutcome, LookedOver } from './look-over-words'
import { appendRecord } from './record'
import { asData } from './words'

/** To put something right takes a few steps, also when it had used all of its own. */
const FOR_REPAIR = 30

/** In the same step that keeps what the reader said. */
export async function letGoOn(q: Query, orgId: string, jobId: string, now: Date): Promise<void> {
  const [job] = await q<{ held: Date | null }>(`SELECT "heldForCheck" AS "held" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "status" = 'waiting' AND "statusReason" = 'being-checked' FOR UPDATE`, orgId, jobId)
  if (!job?.held) return
  const open = await q(`WITH ${unlooked(`j."organizationId" = $1 AND j."id" = $2`, true)} SELECT 1 AS x FROM "things" UNION ALL SELECT 1 FROM "CoworkerLookOver" WHERE "organizationId" = $1 AND "jobId" = $2 AND "status" <> 'done' LIMIT 1`, orgId, jobId)
  if (open.length > 0) return
  const looks = await q<{ kind: string; name: string; result: LookedOver }>(`SELECT "kind","name","result" FROM "CoworkerLookOver" WHERE "organizationId" = $1 AND "jobId" = $2 AND "doneAt" >= $3::timestamptz ORDER BY "startedAt", "id"`, orgId, jobId, job.held.toISOString())
  const wrong = looks.flatMap((l) => l.result.checks.filter((c) => c.level === 'critical' && (c.state === 'faults' || c.state === 'missing')).map((c) => sayWrong(l.kind === 'answer' ? 'your answer' : `the file "${l.name}"`, c)))
  if (wrong.length > 0) {
    await q(`INSERT INTO "CoworkerMessage" ("id","organizationId","jobId","role","text","turn","createdAt","news") VALUES ($1,$2,$3,'news',$4,NULL,$5::timestamptz,$6::jsonb)`, randomUUID(), orgId, jobId,
      `Before this job is done: a reader who did not make the work found something that must be right in this firm.\n${wrong.join('\n')}\nPut it right now, and give the whole answer again. If it is right as it is, say why. This comes only once.`, now.toISOString(), JSON.stringify({ step: null, state: 'done' }))
    await appendRecord(q, { orgId, event: 'sent-back', jobId, actorId: 'forge', summary: `${wrong.length} that must be right` }, now)
  }
  await q(`UPDATE "CoworkerJob" SET "status" = 'queued', "statusReason" = NULL, "maxSteps" = GREATEST("maxSteps", "steps" + $4::int), "updatedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = $2`, orgId, jobId, now.toISOString(), wrong.length > 0 ? FOR_REPAIR : 0)
}

/** The rule is the firm's own word. What was read in the files is only data. */
function sayWrong(where: string, c: CheckOutcome): string {
  const found = c.state === 'missing' ? `Not found: ${c.missing ?? ''}` : c.faults.slice(0, 5).map((f) => `${f.place ? `${f.place}: ` : ''}"${f.quote}" ${f.why}${f.other ? ` But "${f.other.name}"${f.other.place ? `, ${f.other.place}` : ''} says: "${f.other.quote}"` : ''}`).join('\n')
  return `In ${where}, ${c.name}: ${c.text}\n${asData(found)}`
}
