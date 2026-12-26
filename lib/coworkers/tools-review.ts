/** The one look at finished work, done by the engine itself before it answers. See fresh-look.ts. */
import { z } from 'zod'

import type { CoworkerDb, Query } from './db'
import { hasWords } from './file-kinds'
import { jobFiles, rootJob } from './files'
import { faultsIn, freshAsk, FRESH_RULES, type Finished } from './fresh-look'
import { list, N, T } from './gives'
import type { KeptPage } from './kept'
import { lookForGaps } from './not-found'
import { objectsIn, type AskReader } from './reader'
import { wantedOf } from './second-look'
import { defineAction, NotDoneError, type ToolContext, type ToolDef } from './tools'

const MOST_FILES = 3

export interface ReviewConfig {
  db: CoworkerDb
  ask: AskReader
  /** The words of a file of this job. */
  words: (ctx: ToolContext, fileId: string) => Promise<string>
  /** All pages this job read. */
  pages: (ctx: ToolContext) => Promise<readonly KeptPage[]>
  now?: () => number
}

export function reviewTool(o: ReviewConfig): ToolDef {
  return {
    id: 'review', name: 'Last look', about: 'one last look at finished work',
    actions: {
      look: defineAction({
        returns: z.strictObject({ looked: z.boolean(), faults: list({ quote: T, why: T }) }),
        asksModel: true, ownNotes: true, risk: 'R', describe: 'One last look at the finished work.', args: z.strictObject({ answer: z.string().max(200_000), open: z.string().max(1000).optional() }), summary: () => 'Look over the finished work once',
        run: async (a, ctx) => {
          const got = await o.db.tx(async (q) => {
            const root = (await rootJob(q, ctx.orgId, ctx.jobId)) ?? ctx.jobId
            return { files: await made(q, ctx), facts: await goodFacts(q, ctx.orgId, root), want: await wantedOf(q, ctx.orgId, root, new Date(o.now?.() ?? Date.now())) }
          })
          if (got.files.length === 0 && got.facts.length === 0 && a.answer.length < 400) return { result: { looked: false, faults: [] }, label: 'private', outsideText: false }
          const files: Array<{ name: string; text: string }> = []
          for (const f of got.files) files.push({ name: f.name, text: await o.words(ctx, f.id) })
          const work: Finished = { said: got.want.said, limits: got.want.limits, facts: got.facts, answer: a.answer, open: a.open, files }
          const said = await o.ask(ctx, `review:${ctx.actionId}`, { messages: [{ role: 'system', text: FRESH_RULES }, { role: 'user', text: freshAsk(work) }], tools: [], maxOutput: 1500, think: 'normal' })
          if (!said.ok) throw new NotDoneError(said.why)
          const faults = faultsIn(objectsIn(said.reply.text), work)
          if (faults === null) throw new NotDoneError('not-answering')
          return { result: { looked: true, faults }, label: 'private', outsideText: true }
        },
      }),
      gaps: defineAction({
        returns: z.strictObject({ gaps: N, found: list({ said: T, page: T, place: T, ask: T, covers: T, quote: T }), open: list({ ask: T, words: z.array(T) }) }),
        asksModel: true, ownNotes: true, risk: 'R', describe: 'Asks all pages that were read once more for what the finished work calls not found.', args: z.strictObject({ answer: z.string().max(200_000), open: z.string().max(1000).optional() }), summary: () => 'Look once more for what was not found',
        run: async (a, ctx) => {
          const got = await o.db.tx(async (q) => ({ files: await made(q, ctx), want: await wantedOf(q, ctx.orgId, (await rootJob(q, ctx.orgId, ctx.jobId)) ?? ctx.jobId, new Date(o.now?.() ?? Date.now())) }))
          const files: Array<{ name: string; text: string }> = []
          for (const f of got.files) files.push({ name: f.name, text: await o.words(ctx, f.id) })
          return { result: await lookForGaps(o.ask, ctx, { said: got.want.said, answer: a.answer, open: a.open, files }, () => o.pages(ctx)), label: 'private', outsideText: true }
        },
      }),
    },
  }
}

/** The files of this job, the newest one of each name: an older one was replaced by it. */
const made = async (q: Query, ctx: ToolContext) => [...new Map((await jobFiles(q, ctx.orgId, ctx.jobId)).filter((f) => f.source === 'coworker' && hasWords(f.type)).map((f) => [f.name, f])).values()].slice(-MOST_FILES)

/** Facts that passed the check in this job or a helper's, newest first when there are many. */
async function goodFacts(q: Query, orgId: string, rootId: string): Promise<Array<{ fact: string; quote: string }>> {
  const rows = await q<{ facts: Array<{ fact: string; quote: string }>; good: number[] }>(
    `WITH RECURSIVE team AS (SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 UNION SELECT c."id" FROM "CoworkerJob" c JOIN team t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1)
     SELECT "args"->'facts' AS "facts", "result"->'good' AS "good" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" IN (SELECT "id" FROM team) AND "tool" = 'web' AND "action" = 'check' AND "status" = 'done' ORDER BY "createdAt" DESC, "id" DESC LIMIT 20`, orgId, rootId)
  const all = rows.flatMap((r) => r.good.flatMap((n) => { const f = r.facts[n - 1]; return f ? [{ fact: f.fact, quote: f.quote }] : [] }))
  return [...new Map(all.map((f) => [f.fact, f])).values()].slice(0, 60)
}
