/** The person's side of changing the model of a talk that is under way (M09). See model-moves.ts for the moment it counts from. */
import { randomUUID } from 'node:crypto'

import type { CoworkerDb, Query } from './db'
import { lockTree } from './job-family'
import { LABELS } from './labels'
import { coworkerFor } from './mates'
import { AUTO, chooseModel } from './model-choice'
import { findModel, type ListedModel } from './model-list'
import { needsOf, whyNotModel, type ModelNo } from './model-rule'
import type { Person } from './passkeys'
import { wakeStanding } from './stand-still'
import { FINISHED } from './wake'

export type ChangeAnswer = { ok: true; modelId: string; name: string; /** `now`: nothing was asked yet. `same`: it already works with this one. */ from: 'now' | 'next-step' | 'same' } | { ok: false; why: 'no-such-job' | 'no-such-model' | ModelNo }
interface Job { id: string; parentJobId: string | null; coworkerId: string; modelId: string | null; status: string; statusReason: string | null; label: number; begun: boolean }

export class ModelChanges {
  private readonly now: () => number
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) { this.now = cfg.now ?? Date.now }

  /** For the talk and every helper still at work. A helper the new model may not do keeps its own. */
  ask(who: Person, jobId: string, modelId: string): Promise<ChangeAnswer> {
    return this.cfg.db.tx(async (q): Promise<ChangeAnswer> => {
      const at = new Date(this.now())
      const mine = await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3 AND "parentJobId" IS NULL AND "checkId" IS NULL`, who.orgId, jobId, who.userId)
      if (mine.length === 0) return { ok: false, why: 'no-such-job' }
      await lockTree(q, who.orgId, jobId)
      const jobs = await q<Job>(
        `WITH RECURSIVE tree AS (SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3 AND "parentJobId" IS NULL AND "checkId" IS NULL
           UNION SELECT c."id" FROM "CoworkerJob" c JOIN tree t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1)
         SELECT j.*, (j."status" = 'working' OR EXISTS (SELECT 1 FROM "CoworkerModelCall" m WHERE m."organizationId" = $1 AND m."jobId" = j."id")) AS "begun" FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."id" IN (SELECT "id" FROM tree) ORDER BY j."createdAt", j."id"`, who.orgId, jobId, who.userId)
      const root = jobs.find((j) => j.parentJobId === null)
      if (!root) return { ok: false, why: 'no-such-job' }
      const model = await this.wanted(q, who, root, modelId, at)
      if (!('id' in model)) return { ok: false, why: model.why }
      const no = await this.whyNot(q, who, root, model)
      if (no) return { ok: false, why: no }
      const team = jobs.filter((j) => j !== root && !FINISHED.includes(j.status))
      const all = [root, ...(await Promise.all(team.map(async (j) => ((await this.whyNot(q, who, j, model)) ? [] : [j])))).flat()]
      let from: 'now' | 'next-step' | 'same' = 'same'
      for (const j of all) {
        const one = await this.write(q, who, j, model, at)
        if (j === root || from === 'same') from = one
      }
      await wakeStanding(q, { orgId: who.orgId, jobIds: all.map((j) => j.id) }, at)
      return { ok: true, modelId: model.id, name: model.name, from }
    })
  }

  private async wanted(q: Query, who: Person, job: Job, id: string, now: Date): Promise<ListedModel | { why: ModelNo | 'no-such-model' }> {
    if (id !== AUTO) return (await findModel(q, who, id)) ?? { why: 'no-such-model' }
    const c = await coworkerFor(q, who, job.coworkerId)
    const m = await chooseModel(q, who, { coworkerId: job.coworkerId, tools: c?.tools ?? [], label: LABELS[job.label] ?? 'identity', job: AUTO, now, away: job.statusReason === 'waiting-for-model' ? job.modelId : null })
    return m.ok ? (await findModel(q, who, m.modelId))! : { why: m.why }
  }
  private async whyNot(q: Query, who: Person, job: Job, m: ListedModel): Promise<ModelNo | null> {
    const c = await coworkerFor(q, who, job.coworkerId)
    return whyNotModel(m, { label: LABELS[job.label] ?? 'identity', needs: needsOf(c?.tools ?? []) })
  }

  private async write(q: Query, who: Person, job: Job, m: ListedModel, at: Date): Promise<'now' | 'next-step' | 'same'> {
    await q(`UPDATE "CoworkerModelChange" SET "state" = 'replaced' WHERE "organizationId" = $1 AND "jobId" = $2 AND "state" = 'asked'`, who.orgId, job.id)
    // It may be waiting for a machine that is off. The new one is asked at once.
    const go = `"notBefore" = CASE WHEN "statusReason" = 'waiting-for-model' THEN NULL ELSE "notBefore" END, "statusReason" = CASE WHEN "statusReason" = 'waiting-for-model' THEN NULL ELSE "statusReason" END`
    if (job.modelId === m.id) return 'same'
    if (!job.begun) {
      // No model has read a word yet, so nothing has to be made shorter.
      await q(`UPDATE "CoworkerJob" SET "modelId" = $3, "modelBy" = 'change', "modelWhy" = 'You chose it for this job.', "room" = NULL, ${go} WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, job.id, m.id)
      return 'now'
    }
    await q(`INSERT INTO "CoworkerModelChange" ("id","organizationId","jobId","userId","modelId","at") VALUES ($1,$2,$3,$4,$5,$6::timestamptz)`, randomUUID(), who.orgId, job.id, who.userId, m.id, at.toISOString())
    await q(`UPDATE "CoworkerJob" SET ${go} WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, job.id)
    return 'next-step'
  }
}
