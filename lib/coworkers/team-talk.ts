/**
 * What a helper and the coworker that leads say to each other while the helper works: a question back, its answer, and
 * "stop". A helper that asks when something is missing does far better than one that guesses; one that waits for ever
 * does not, so every question carries its own guess and goes on with it after ten minutes.
 */
import { z } from 'zod'

import type { CoworkerDb, Query } from './db'
import { lockAction, lockJob, setStatus, type JobRow } from './gate'
import { all, maybe, T, YES } from './gives'
import { LABELS } from './labels'
import { appendRecord } from './record'
import { giveBack, STOPPED_BY_LEAD, stopTree } from './stop'
import { defineAction, NotDoneError, type ToolDef } from './tools'
import { FINISHED, wake } from './wake'

const line = (max: number) => z.string().trim().min(1).max(max)
type Family = JobRow & { parentJobId: string | null }

/** `nameOf` is what people see. */
export function talkActions(db: CoworkerDb, now: () => number, nameOf: (id: string) => string): ToolDef['actions'] {
  return {
    question: defineAction({
      returns: all({ answer: maybe(T) }),
      risk: 'D', waitsForAnswer: true, leadAnswers: true, planFirst: 'open',
      args: z.strictObject({ question: line(600), myGuess: line(400).describe('What you will take for true if no answer comes') }),
      describe: 'Ask the coworker that gave you this task, when it is unclear or something is missing that changes your work and you cannot find it yourself. You wait for the answer. At most twice.',
      summary: (a) => `Asks back: ${a.question}`,
      // The gate leaves it open, and the answer closes it.
      run: async () => { throw new NotDoneError('only-the-lead-answers') },
    }),
    answer: defineAction({
      returns: all({ answered: YES }),
      risk: 'D', args: z.strictObject({ question: line(60), answer: z.string().trim().min(1).max(4000).nullable() }),
      summary: (a) => (a.answer ? `Answers: ${a.answer}` : 'Does not know the answer either'),
      run: async (a, ctx) => db.tx(async (q) => {
        const lead = (await lockJob(q, ctx.orgId, ctx.jobId))!
        const [ref] = await q<{ jobId: string }>(`SELECT "jobId" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "id" = $2 AND "tool" = 'team' AND "action" = 'question'`, ctx.orgId, a.question)
        const helper = ref ? ((await lockJob(q, ctx.orgId, ref.jobId)) as Family | null) : null
        if (!helper || helper.parentJobId !== ctx.jobId) throw new NotDoneError('not your helper')
        const asked = await lockAction(q, ctx.orgId, a.question)
        if (asked?.status !== 'waiting') throw new NotDoneError('no longer open')
        const at = new Date(now())
        await setStatus(q, asked, 'done', a.answer ? 'answered' : 'no-answer', at, { answer: a.answer })
        // The answer may hold what the one that leads has read, so the helper's job gets as strict as that one.
        await q(`UPDATE "CoworkerJob" SET "label" = GREATEST("label", $3::smallint), "sawOutsideText" = "sawOutsideText" OR $4::boolean WHERE "organizationId" = $1 AND "id" = $2`, ctx.orgId, helper.id, lead.label, lead.sawOutsideText)
        await appendRecord(q, { orgId: ctx.orgId, event: 'answered', jobId: helper.id, actionId: asked.id, actorId: ctx.coworkerId, summary: a.answer ?? 'no answer', contentHash: asked.hash }, at)
        await wake(q, ctx.orgId, helper.id, 'needs-answer', at)
        return { result: { answered: a.answer !== null }, label: LABELS[helper.label] ?? 'private', outsideText: helper.sawOutsideText }
      }),
    }),
    stop: defineAction({
      returns: all({ stopped: YES }),
      risk: 'D', args: z.strictObject({ coworker: line(100).describe('Its id, such as w03') }),
      describe: 'Stop a coworker you asked, when its part is no longer needed or is wrong.',
      summary: (a) => `Stops ${nameOf(a.coworker)}`,
      run: async (a, ctx) => db.tx(async (q) => {
        await lockJob(q, ctx.orgId, ctx.jobId)
        const open = await openHelper(q, ctx.orgId, ctx.jobId, a.coworker)
        if (!open) throw new NotDoneError('that coworker is not working')
        await stopTree(q, ctx.orgId, open, { reason: STOPPED_BY_LEAD, by: ctx.coworkerId, now: new Date(now()) })
        await giveBack(q, ctx.orgId, open)
        return { result: { stopped: true }, label: 'public', outsideText: false }
      }),
    }),
  }
}

async function openHelper(q: Query, orgId: string, jobId: string, coworker: string): Promise<string | null> {
  const [r] = await q<{ id: string }>(`SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "parentJobId" = $2 AND "coworkerId" = $3 AND NOT "status" = ANY($4::text[]) ORDER BY "createdAt" DESC, "id" DESC LIMIT 1`, orgId, jobId, coworker, FINISHED)
  return r?.id ?? null
}

/** What a helper took for true because nobody answered. It stands in its account, whatever it writes itself. */
export async function assumedBy(q: Query, orgId: string, jobId: string): Promise<Array<{ question: string; guess: string }>> {
  const rows = await q<{ args: { question: string; myGuess: string } }>(
    `SELECT "args" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "tool" = 'team' AND "action" = 'question' AND "status" = 'done' AND "result"->>'answer' IS NULL ORDER BY "createdAt","id"`, orgId, jobId)
  return rows.map((r) => ({ question: r.args.question, guess: r.args.myGuess }))
}
