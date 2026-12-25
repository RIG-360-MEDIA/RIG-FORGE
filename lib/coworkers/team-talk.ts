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
import { defineAction, NotDoneError, type ToolContext, type ToolDef } from './tools'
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
      risk: 'D', args: z.strictObject({ coworker: line(100).describe('Its id, such as w03'), part: PART }),
      describe: 'Stop a coworker you asked, when its part is no longer needed or is wrong.',
      summary: (a) => `Stops ${nameOf(a.coworker)}`,
      run: async (a, ctx) => db.tx(async (q) => {
        await lockJob(q, ctx.orgId, ctx.jobId)
        const open = await helperOf(q, ctx, a, 'open')
        await stopTree(q, ctx.orgId, open, { reason: STOPPED_BY_LEAD, by: ctx.coworkerId, now: new Date(now()) })
        await giveBack(q, ctx.orgId, open)
        return { result: { stopped: true }, label: 'public', outsideText: false }
      }),
    }),
  }
}

/** Three of the same kind may work side by side, so the name alone does not say which one is meant. */
export const PART = z.string().regex(/^t\d{1,4}[ch]\d{1,3}$/).optional().describe('Which part of it, such as t3c0, when you asked it more than once')

/** The helper that is meant. More than one it could be: nothing is done on a guess. */
export async function helperOf(q: Query, ctx: Pick<ToolContext, 'orgId' | 'jobId'>, a: { coworker: string; part?: string }, want: 'open' | 'finished'): Promise<string> {
  const all = await q<{ id: string; status: string; parts: string[] | null; task: string }>(
    `SELECT j."id", j."status", left(split_part(j."goal", E'\\n', 1), 80) AS "task",
            (SELECT array_agg(x."requestKey" ORDER BY x."createdAt", x."requestKey") FROM "CoworkerAction" x WHERE x."organizationId" = $1 AND x."jobId" = $2 AND x."tool" = 'team' AND x."action" IN ('ask','again','collect') AND COALESCE(x."result"->>'jobId', x."args"->>'jobId') = j."id") AS "parts"
     FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."parentJobId" = $2 AND j."coworkerId" = $3 ORDER BY j."createdAt", j."id"`, ctx.orgId, ctx.jobId, a.coworker)
  const fits = (r: { status: string }): boolean => FINISHED.includes(r.status) === (want === 'finished')
  if (a.part !== undefined) {
    const one = all.find((r) => r.parts?.includes(a.part!))
    if (!one) throw new NotDoneError(`no-such-part: ${a.part} is no part you gave to this coworker${all.length > 0 ? `. Its parts: ${named(all)}` : ''}`)
    if (!fits(one)) throw new NotDoneError(want === 'open' ? 'that coworker is not working' : 'that coworker is still working')
    return one.id
  }
  const meant = all.filter(fits)
  if (meant.length > 1) throw new NotDoneError(`which-part: this coworker has more than one part. Say which with "part": ${named(meant)}`)
  if (meant[0]) return meant[0].id
  throw new NotDoneError(all.length === 0 ? 'that coworker has not worked on this job. Ask it first' : want === 'open' ? 'that coworker is not working' : 'that coworker is still working')
}
const named = (rows: ReadonlyArray<{ parts: string[] | null; task: string }>): string => rows.map((r) => `${r.parts?.[0] ?? '?'} (${r.task})`).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).join('; ')

/** What a helper took for true because nobody answered. It stands in its account, whatever it writes itself. */
export async function assumedBy(q: Query, orgId: string, jobId: string): Promise<Array<{ question: string; guess: string }>> {
  const rows = await q<{ args: { question: string; myGuess: string } }>(
    `SELECT "args" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "tool" = 'team' AND "action" = 'question' AND "status" = 'done' AND "result"->>'answer' IS NULL ORDER BY "createdAt","id"`, orgId, jobId)
  return rows.map((r) => ({ question: r.args.question, guess: r.args.myGuess }))
}
