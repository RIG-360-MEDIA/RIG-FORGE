/**
 * "While reading the tender I saw that the experience letter has run out." Work found on the side becomes a card with
 * Start; it never waits and never starts itself. The card must name a step that really read something in this job: subject
 * and date come from Forge's record of that step, not from the model, so there is no made-up "you have a mail from …".
 */
import { z } from 'zod'

import type { Cover } from './coverage'
import type { CoworkerDb, Query } from './db'
import { makeOffer, type Taker } from './offers'
import { MAX_GOAL, startJob } from './start'
import { nameJob } from './title'
import { defineAction, NotDoneError, type ActionDef, type ToolContext } from './tools'
import { isRecord, stamp } from './words'

/** A job that was started to look may put more cards than one that has other work. */
const MOST = { look: 5, other: 2 } as const
const STEP = /^t\d{1,4}[ch]\d{1,2}$/

export const suggestArgs = z.strictObject({
  title: z.string().trim().min(3).max(60).describe('What to do, in a few words'),
  why: z.string().trim().min(3).max(200).describe('One sentence: what the person gains'),
  task: z.string().trim().min(10).max(2000).describe('The whole task, so that someone who has not read this can do it'),
  from: z.string().max(12).describe('The step in which you read it, such as t3c0'),
})

interface Read { tool: string; action: string; args: unknown; result: unknown; cover: Cover | null; at: Date; summary: string }
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.replace(/\s+/g, ' ').trim().slice(0, 120) : null)

/** The thing that was read: the mail, file or page, else what was asked for. */
export function thingRead(r: Pick<Read, 'tool' | 'action' | 'args' | 'result' | 'cover' | 'at' | 'summary'>): { source: string; line: string } {
  const opened = r.cover?.opened?.[0]
  const got = isRecord(r.result) ? r.result : {}
  const name = text(got.subject) ?? text(got.title) ?? text(opened?.name) ?? text(got.name) ?? text(r.summary) ?? `${r.tool} ${r.action}`
  const from = text(got.from)
  const when = text(got.date) ?? text(got.sentAt) ?? stamp(r.at)
  return { source: `${r.tool}:${opened?.id ?? JSON.stringify(r.args)}`, line: `${name}${from ? `, from ${from}` : ''}, ${when}` }
}

async function suggest(q: Query, a: z.infer<typeof suggestArgs>, c: ToolContext, now: Date): Promise<{ card: 'made' | 'there-already' }> {
  const [job] = await q<{ mode: string | null; sawOutsideText: boolean; label: number; scheduleId: string | null }>(`SELECT "mode","sawOutsideText","label","scheduleId" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3 AND "parentJobId" IS NULL FOR UPDATE`, c.orgId, c.jobId, c.userId)
  if (!job) throw new NotDoneError('only the coworker that leads the job may suggest')
  if (!STEP.test(a.from)) throw new NotDoneError('no-such-step')
  const [read] = await q<Read>(
    `SELECT "tool","action","args","result","cover","summary", COALESCE("finishedAt","createdAt") AS "at" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "requestKey" = $3 AND "status" = 'done' AND "risk" = 'R' AND "tool" NOT IN ('results','skills','memory')`,
    c.orgId, c.jobId, a.from)
  if (!read) throw new NotDoneError('no-such-step: name the step in which you read a mail, file, page or list')
  const had = await q(`SELECT 1 AS x FROM "CoworkerOffer" WHERE "organizationId" = $1 AND "jobId" = $2 AND "kind" = 'work'`, c.orgId, c.jobId)
  if (had.length >= (job.mode === 'look' ? MOST.look : MOST.other)) throw new NotDoneError('no more cards in this job: write the rest in your answer')
  const thing = thingRead(read)
  const made = await makeOffer(q, c, { kind: 'work', jobId: c.jobId, scheduleId: job.scheduleId, source: thing.source, sourceLine: thing.line, coworkerId: c.coworkerId, title: a.title, why: a.why, body: { task: a.task }, fromOutside: job.sawOutsideText, label: job.label }, now)
  // Why it is not shown is the person's business; the coworker only hears that there is nothing more to do.
  return { card: made.ok ? 'made' : 'there-already' }
}

export function suggestAction(db: CoworkerDb, now: () => number = Date.now): Record<string, ActionDef<never>> {
  return {
    suggest: defineAction({
      risk: 'D', planFirst: 'open', args: suggestArgs, returns: z.object({ card: z.enum(['made', 'there-already']) }),
      describe: 'Put other work you came across on a card for the person. They start it or not; you go on with your own task and do not do it yourself.',
      summary: (a) => `Suggest: ${a.title}`,
      run: async (a, c) => ({ result: await db.tx((q) => suggest(q, a, c, new Date(now()))), label: 'private', outsideText: false }),
    }),
  }
}

/** Start: an ordinary job with every usual question. The person read the task but did not write it, so addresses in it stay unknown ones. */
export const takeWork: Taker = async (q, who, o, now) => {
  const task = typeof o.body.task === 'string' ? o.body.task : ''
  const [from] = o.jobId ? await q<{ coworkerId: string; modelId: string; projectId: string | null }>(`SELECT "coworkerId","modelId","projectId" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3`, who.orgId, o.jobId, who.userId) : []
  if (!from || task === '') return { ok: false, why: 'not-found' }
  const r = await startJob(q, who, { goal: task.slice(0, MAX_GOAL), coworkerId: from.coworkerId, modelId: from.modelId, projectId: from.projectId, notTyped: { label: o.label, fromOutside: o.fromOutside } }, now)
  if (!r.ok) return r
  await q(`UPDATE "CoworkerJob" SET "standing" = $3::jsonb WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, r.id, JSON.stringify({ kind: 'card', source: o.sourceLine }))
  await nameJob(q, who.orgId, r.id, o.title)
  return r
}
