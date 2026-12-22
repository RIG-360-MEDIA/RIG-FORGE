/**
 * How coworkers ask each other for help (system 5). A helper is an ordinary job of its own with its own tools,
 * so it goes through the same gate. It inherits everything strict from the job that asked: the content label,
 * the "has read outside text" mark, the model, the time limit, and a share of the steps left.
 */
import { randomUUID } from 'node:crypto'
import { z } from 'zod'

import type { CoworkerDb } from './db'
import { lockJob, type JobRow } from './gate'
import { LABELS } from './labels'
import { appendRecord } from './record'
import { defineAction, NotDoneError, type ToolDef } from './tools'

const MAX_HELPERS_PER_JOB = 10
const MAX_DEPTH = 2
const MAX_HELPER_STEPS = 30

type FullJob = JobRow & { parentJobId: string | null; modelId: string | null; answer: string | null }

export const FINISHED = ['done', 'stopped', 'failed']

/** `mayAsk` says which coworkers can be asked by which; `nameOf` is what people see. */
export function teamTool(db: CoworkerDb, mayAsk: (from: string, to: string) => boolean, now: () => number = Date.now, nameOf: (id: string) => string = (id) => id): ToolDef {
  return {
    id: 'team',
    name: 'Coworkers',
    actions: {
      ask: defineAction({
        risk: 'D',
        args: z.object({ coworker: z.string().min(1).max(100), task: z.string().min(1).max(8000) }).strict(),
        describe: 'Ask another coworker to do a part of the job. Give the full task; it sees nothing else.',
        summary: (a) => `Ask ${nameOf(a.coworker)}: ${a.task}`,
        run: async (a, ctx) => {
          if (!mayAsk(ctx.coworkerId, a.coworker)) throw new NotDoneError('that coworker cannot be asked')
          const jobId = await db.tx(async (q) => {
            const parent = (await lockJob(q, ctx.orgId, ctx.jobId)) as FullJob | null
            if (!parent) throw new NotDoneError('job not found')
            // The person may have pressed Stop between the gate's check and this lock.
            if (!['planning', 'working'].includes(parent.status)) throw new NotDoneError('this job has ended')
            let depth = 1
            for (let up = parent.parentJobId; up; depth++) {
              const [row] = await q<{ parentJobId: string | null }>(`SELECT "parentJobId" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2`, ctx.orgId, up)
              up = row?.parentJobId ?? null
            }
            if (depth > MAX_DEPTH) throw new NotDoneError('helpers cannot ask for more helpers')
            const [n] = await q<{ n: bigint }>(`SELECT count(*) AS n FROM "CoworkerJob" WHERE "organizationId" = $1 AND "parentJobId" = $2`, ctx.orgId, parent.id)
            if (Number(n?.n ?? 0) >= MAX_HELPERS_PER_JOB) throw new NotDoneError('too many helpers')
            const at = new Date(now()).toISOString()
            const id = randomUUID()
            const steps = Math.min(MAX_HELPER_STEPS, Math.floor((parent.maxSteps - parent.steps) / 2))
            if (steps < 1) throw new NotDoneError('not enough steps left')
            await q(
              `INSERT INTO "CoworkerJob" ("id","organizationId","userId","projectId","coworkerId","parentJobId","goal","status","label","sawOutsideText","maxSteps","modelId","createdAt","updatedAt","deadlineAt")
               VALUES ($1,$2,$3,$4,$5,$6,$7,'queued',$8::smallint,$9::boolean,$10::int,$11,$12::timestamptz,$12::timestamptz,$13::timestamptz)`,
              id, ctx.orgId, parent.userId, parent.projectId, a.coworker, parent.id, a.task, parent.label, parent.sawOutsideText, steps, parent.modelId, at, parent.deadlineAt.toISOString(),
            )
            // The helper's steps come out of the job's own, so helpers never add to what a job may do.
            await q(`UPDATE "CoworkerJob" SET "maxSteps" = GREATEST(1, "maxSteps" - $3::int) WHERE "organizationId" = $1 AND "id" = $2`, ctx.orgId, parent.id, steps)
            await appendRecord(q, { orgId: ctx.orgId, event: 'helper-asked', jobId: id, actionId: ctx.actionId, actorId: ctx.coworkerId, summary: `${a.coworker}: ${a.task}` }, new Date(now()))
            return id
          })
          return { result: { jobId }, label: 'public', outsideText: false }
        },
      }),
      collect: defineAction({
        risk: 'R',
        args: z.object({ jobId: z.string().min(1).max(200) }).strict(),
        summary: (a) => `Read the result of helper ${a.jobId.slice(0, 8)}`,
        run: async (a, ctx) => {
          const [child] = await db.tx((q) =>
            q<FullJob>(`SELECT * FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "parentJobId" = $3`, ctx.orgId, a.jobId, ctx.jobId),
          )
          if (!child) throw new NotDoneError('not your helper')
          if (!FINISHED.includes(child.status)) throw new NotDoneError('not finished')
          return {
            result: { coworker: child.coworkerId, finished: child.status === 'done', answer: child.answer ?? 'No answer.' },
            // What the helper read decides how strict its answer is. A job is never "identity": such content is withheld.
            label: LABELS[child.label] ?? 'private',
            outsideText: child.sawOutsideText,
          }
        },
      }),
    },
  }
}
