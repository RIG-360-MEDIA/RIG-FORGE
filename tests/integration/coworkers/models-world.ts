// Two small firms with a few models, for the tests about choosing, adding, comparing and paying. All names are made up.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'

process.env.FIELD_ENCRYPTION_KEY ??= randomBytes(24).toString('hex')

import type { Person } from '../../../lib/coworkers/passkeys'
import { freshDatabase, type TestDb } from './harness'

export const P = (orgId: string, userId: string): Person => ({ orgId, userId })
export const [boss, asha, ravi, zoya] = [P('firm-a', 'boss'), P('firm-a', 'asha'), P('firm-a', 'ravi'), P('firm-b', 'zoya')]
export const must = <T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> => { assert.ok(r.ok, JSON.stringify(r)); return r as Extract<T, { ok: true }> }

export interface ModelOver { org?: string; name?: string; inside?: boolean; work?: boolean; price?: number; out?: number; reads?: number; writes?: number; marks?: string[]; on?: boolean; backup?: string | null; address?: string; settings?: object; service?: string | null }
export async function addModel(t: TestDb, id: string, o: ModelOver = {}): Promise<void> {
  const inside = o.inside ?? false
  await t.q(
    `INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","workAllowed","paidNoTraining","contextTokens","maxOutput","inMicros","outMicros","marks","backupId","enabled","settings","service")
     VALUES ($1,$2,$3,$2,$4,$5::boolean,$6::boolean,$6::boolean,$7::int,$8::int,$9::bigint,$10::bigint,$11::text[],$12,$13::boolean,$14::jsonb,$15)`,
    o.org ?? '*', id, o.name ?? id[0]!.toUpperCase() + id.slice(1), o.address ?? (inside ? 'http://10.0.0.9/v1' : `https://${id}.example/v1`), inside, o.work ?? true, o.reads ?? 60_000, o.writes ?? 4_000, o.price ?? 0, o.out ?? o.price ?? 0, o.marks ?? ['chat', 'tools'], o.backup ?? null, o.on ?? true, JSON.stringify(o.settings ?? {}), o.service ?? null)
}

export async function modelsWorld(o: { withForge?: boolean } = {}): Promise<TestDb> {
  const t = await freshDatabase(o)
  if (o.withForge) return t
  for (const [who, role] of [[boss, 'ADMIN'], [asha, 'EMPLOYEE'], [ravi, 'EMPLOYEE'], [zoya, 'ADMIN']] as const) await t.q(`INSERT INTO "User" ("id","organizationId","name","role","isActive") VALUES ($1,$2,initcap($1),$3,true)`, who.userId, who.orgId, role)
  await t.q(`CREATE TYPE "NotificationType" AS ENUM ('ADMIN_MESSAGE','TASK_DONE','TASK_OVERDUE')`)
  await t.q(`CREATE TABLE "Notification" ("id" text PRIMARY KEY, "organizationId" text, "userId" text, "type" "NotificationType", "title" text, "body" text, "read" boolean NOT NULL DEFAULT false, "linkTo" text, "createdAt" timestamp)`)
  await t.q(`ALTER TABLE "Project" ADD COLUMN "isActive" boolean DEFAULT true`)
  return t
}

/** Empties what the model tests write, so each test starts clean. */
export async function clean(t: TestDb): Promise<void> {
  await t.q(`DELETE FROM "CoworkerJob" WHERE "parentJobId" IS NOT NULL`)
  for (const table of ['CoworkerJob', 'CoworkerModel', 'CoworkerModelChoice', 'CoworkerModelUse', 'CoworkerModelExam', 'CoworkerModelKey', 'CoworkerModelLook', 'CoworkerSwitch', 'CoworkerBudget', 'CoworkerSchedule', 'CoworkerCaller', 'CoworkerMate', 'Notification']) await t.q(`DELETE FROM "${table}"`)
}
export const exam = (t: TestDb, modelId: string, mark: string, passed = true, org = '*', at = '2026-12-01T00:00:00Z'): Promise<unknown> =>
  t.q(`INSERT INTO "CoworkerModelExam" ("id","organizationId","modelId","mark","exam","passed","at") VALUES (gen_random_uuid()::text,$1,$2,$3,'Forms, 20 jobs',$4::boolean,$5::timestamptz)`, org, modelId, mark, passed, at)
export const jobRow = async (t: TestDb, id: string): Promise<{ modelId: string | null; modelBy: string | null; modelWhy: string | null; label: number; status: string; statusReason: string | null; answer: string | null; coworkerId: string; parentJobId: string | null }> =>
  (await t.q<Awaited<ReturnType<typeof jobRow>>>(`SELECT * FROM "CoworkerJob" WHERE "id" = $1`, id))[0]!
export const notes = async (t: TestDb, id: string): Promise<string[]> => (await t.q<{ text: string }>(`SELECT "text" FROM "CoworkerMessage" WHERE "jobId" = $1 AND "role" = 'note' ORDER BY "seq"`, id)).map((m) => m.text)
