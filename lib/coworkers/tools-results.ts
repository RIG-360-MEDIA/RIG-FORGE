/** Lets a coworker read again what a step of this same job brought, in parts, instead of doing the step twice. */
import { z } from 'zod'

import type { CoworkerDb, Query } from './db'
import { LABELS } from './labels'
import { all, list, maybe, N, T } from './gives'
import { defineAction, NotDoneError, type ToolContext, type ToolDef, type ToolOutcome } from './tools'
import { partEnd, readable, SHOWN_CHARS } from './words'

/** `t3h0:t4c0` is step t4c0 of the coworker whose result came as t3h0. */
const step = z.string().regex(/^(?:t\d{1,4}h\d{1,2}:)?t\d{1,4}[ch]\d{1,2}$/).describe('Step id, such as t3c0. For what a coworker you asked has read: the step of its result first, such as t3h0:t4c0')
const AROUND = 220
const MOST_PLACES = 12

/** What a finished step of this job brought, or of a coworker this job asked. Never of any other job. */
export async function storedResult(q: Query, orgId: string, jobId: string, id: string): Promise<{ result: unknown; label: number; outside: boolean } | null> {
  const find = async (job: string, key: string): Promise<{ result: unknown; label: number; outside: boolean } | null> => (await q<{ result: unknown; label: number; outside: boolean }>(
    `SELECT a."result", j."label", j."sawOutsideText" AS outside FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."organizationId" = a."organizationId" AND j."id" = a."jobId"
     WHERE a."organizationId" = $1 AND a."jobId" = $2 AND a."requestKey" = $3 AND a."status" = 'done'`, orgId, job, key))[0] ?? null
  const [first, inner] = id.split(':') as [string, string | undefined]
  if (inner === undefined) return find(jobId, first)
  const [helper] = await q<{ id: string }>(
    `SELECT c."id" FROM "CoworkerAction" a JOIN "CoworkerJob" c ON c."organizationId" = a."organizationId" AND c."id" = a."args"->>'jobId' AND c."parentJobId" = a."jobId"
     WHERE a."organizationId" = $1 AND a."jobId" = $2 AND a."requestKey" = $3 AND a."tool" = 'team' AND a."action" = 'collect' AND a."status" = 'done'`, orgId, jobId, first)
  return helper ? find(helper.id, inner) : null
}

export function resultTools(db: CoworkerDb): ToolDef[] {
  const load = async (ctx: ToolContext, id: string): Promise<{ text: string; rest: Pick<ToolOutcome, 'label' | 'outsideText'> }> => db.tx(async (q) => {
    const row = await storedResult(q, ctx.orgId, ctx.jobId, id)
    if (!row) throw new NotDoneError('no-such-step')
    // The job already carries the strictest label of everything in it, a helper's too.
    return { text: readable(row.result), rest: { label: LABELS[row.label] ?? 'private', outsideText: row.outside } }
  })
  return [{
    id: 'results', name: 'Earlier results', about: 'read an earlier long result again',
    actions: {
      read: defineAction({
        returns: all({ text: T, from: N, next: maybe(N), size: N }),
        risk: 'R', args: z.strictObject({ step, from: z.number().int().min(0).max(5_000_000).optional().describe('Start at this character') }),
        describe: 'Read again what an earlier step of this job brought, or its next part. Also what a coworker you asked has read.',
        summary: (a) => `Read step ${a.step} again${a.from ? ` from ${a.from}` : ''}`,
        run: async (a, ctx) => {
          const { text, rest } = await load(ctx, a.step)
          const from = Math.min(a.from ?? 0, text.length)
          // Room for the lines around it, so a part is never cut a second time.
          const to = partEnd(text, from, (ctx.shown ?? SHOWN_CHARS) - 200)
          return { result: { step: a.step, from, next: to < text.length ? to : null, size: text.length, text: `\n${text.slice(from, to)}` }, ...rest }
        },
      }),
      find: defineAction({
        returns: all({ found: N, places: list({ from: N, text: T }) }),
        risk: 'R', args: z.strictObject({ step, words: z.string().trim().min(2).max(200) }),
        describe: 'Find words in what an earlier step of this job brought. Gives the places with the text around them.',
        summary: (a) => `Look for "${a.words}" in step ${a.step}`,
        run: async (a, ctx) => {
          const { text, rest } = await load(ctx, a.step)
          const places = findPlaces(text, a.words)
          return { result: { step: a.step, found: places.length, places: places.slice(0, MOST_PLACES).map((at) => ({ from: Math.max(0, at - AROUND), text: text.slice(Math.max(0, at - AROUND), at + AROUND * 2) })) }, ...rest }
        },
      }),
    },
  }]
}

/** Exact words first; when there are none, places where all the words stand close together. */
export function findPlaces(text: string, words: string): number[] {
  const low = text.toLowerCase()
  const spread = (list: number[]): number[] => list.reduce<number[]>((kept, p) => (kept.length === 0 || p - kept.at(-1)! > AROUND ? [...kept, p] : kept), [])
  const all = (w: string): number[] => { const out: number[] = []; for (let i = low.indexOf(w); i >= 0 && out.length < 2000; i = low.indexOf(w, i + w.length)) out.push(i); return out }
  const exact = all(words.toLowerCase())
  if (exact.length > 0) return spread(exact)
  const parts = [...new Set(words.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w.length > 1))]
  if (parts.length < 2) return []
  const others = parts.slice(1).map(all)
  return spread(all(parts[0]!).filter((p) => others.every((o) => o.some((x) => Math.abs(x - p) < AROUND * 2))))
}
