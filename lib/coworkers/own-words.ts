/** Only what the person wrote with their own hands in this job: the task, their messages, and what they typed on a card. Never the coworker's question beside it. */
import type { CoworkerDb } from './db'
import { JOB_FAMILY } from './job-family'
import { isRecord } from './words'

export interface OwnWords { text: string; at: Date }

export async function ownWords(db: CoworkerDb, job: { orgId: string; jobId: string }): Promise<OwnWords[]> {
  return db.tx(async (q) => {
    const [root] = await q<{ id: string; goal: string; createdAt: Date }>(`${JOB_FAMILY} SELECT j."id", j."goal", j."createdAt" FROM "CoworkerJob" j JOIN root ON root."id" = j."id" WHERE j."organizationId" = $1`, job.orgId, job.jobId)
    if (!root) return []
    const messages = await q<OwnWords>(`SELECT "text", "createdAt" AS "at" FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" = $2 AND "role" = 'person' ORDER BY "seq"`, job.orgId, root.id)
    const cards = await q<{ words: string | null; result: unknown; at: Date }>(
      `${JOB_FAMILY} SELECT "words", CASE WHEN "tool" = 'person' THEN "result" END AS "result", COALESCE("finishedAt","createdAt") AS "at" FROM "CoworkerAction"
       WHERE "organizationId" = $1 AND "jobId" IN (SELECT "id" FROM family) AND (("tool" = 'person' AND "status" = 'done') OR ("status" = 'rejected' AND "words" IS NOT NULL)) ORDER BY "createdAt", "id"`, job.orgId, job.jobId)
    const onCards = cards.flatMap((c) => {
      const r = isRecord(c.result) ? c.result : {}
      const answers = Array.isArray(r.answers) ? r.answers.filter(isRecord).map((a) => String(a.answer)) : []
      return [c.words, r.words, ...answers].filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((text) => ({ text, at: c.at }))
    })
    return [{ text: root.goal, at: root.createdAt }, ...messages, ...onCards].sort((a, b) => a.at.getTime() - b.at.getTime())
  })
}
