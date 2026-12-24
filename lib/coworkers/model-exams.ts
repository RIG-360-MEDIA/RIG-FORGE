/**
 * Where an exam writes what a model may do (M04). The marks "browser" and "desktop" come only from here: written in the list by
 * hand they count for nothing. The newest result counts, so a model that fails a later exam loses its mark. Only the exam and
 * the worker use this file; the page has no way to it.
 */
import { randomUUID } from 'node:crypto'
import { z } from 'zod'

import type { CoworkerDb } from './db'
import { appendRecord } from './record'

export const examResult = z.strictObject({
  /** '*' for RIG's own exam of a model on RIG's list, else the firm whose model it is. */
  orgId: z.string().min(1).max(100),
  modelId: z.string().min(1).max(100),
  mark: z.enum(['browser', 'desktop', 'hindi']),
  /** Its name, as the admin reads it: "Forms, 20 jobs". */
  exam: z.string().trim().min(1).max(200),
  passed: z.boolean(),
  score: z.string().max(60).nullable(),
  at: z.date(),
})
export type ExamResult = z.infer<typeof examResult>

/** Throws when the model is not on that list: a result for nothing would hide a mistake of the exam. */
export async function writeExam(db: CoworkerDb, input: ExamResult): Promise<string> {
  const r = examResult.parse(input)
  return db.tx(async (q) => {
    const [m] = await q<{ name: string }>(`SELECT "name" FROM "CoworkerModel" WHERE "organizationId" = $1 AND "id" = $2 AND "removedAt" IS NULL`, r.orgId, r.modelId)
    if (!m) throw new Error(`no such model: ${r.modelId}`)
    const id = randomUUID()
    await q(`INSERT INTO "CoworkerModelExam" ("id","organizationId","modelId","mark","exam","passed","score","at") VALUES ($1,$2,$3,$4,$5,$6::boolean,$7,$8::timestamptz)`, id, r.orgId, r.modelId, r.mark, r.exam, r.passed, r.score, r.at.toISOString())
    if (r.orgId !== '*') await appendRecord(q, { orgId: r.orgId, event: 'model-exam', jobId: null, actorId: 'exam', summary: `${m.name}: ${r.passed ? 'passed' : 'did not pass'} ${r.exam} (${r.mark})` }, r.at)
    return id
  })
}
