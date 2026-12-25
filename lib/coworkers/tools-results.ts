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

interface Stored { result: unknown; label: number; outside: boolean; /** It read something: what it brought is no coworker's own words. */ reading: boolean }
/** For the action called `a`. */
const READING = `(a."risk" = 'R' AND a."tool" NOT IN ('results','plan','team','skills','memory'))`

/** What a finished step of this job brought, or of a coworker this job asked. Never of any other job. */
export async function storedResult(q: Query, orgId: string, jobId: string, id: string): Promise<Stored | null> {
  const find = async (job: string, key: string): Promise<Stored | null> => (await q<Stored>(
    `SELECT a."result", ${READING} AS reading, j."label", j."sawOutsideText" AS outside FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."organizationId" = a."organizationId" AND j."id" = a."jobId"
     WHERE a."organizationId" = $1 AND a."jobId" = $2 AND a."requestKey" = $3 AND a."status" = 'done'`, orgId, job, key))[0] ?? null
  const [first, inner] = id.split(':') as [string, string | undefined]
  if (inner === undefined) return find(jobId, first)
  const [helper] = await q<{ id: string }>(
    `SELECT c."id" FROM "CoworkerAction" a JOIN "CoworkerJob" c ON c."organizationId" = a."organizationId" AND c."id" = a."args"->>'jobId' AND c."parentJobId" = a."jobId"
     WHERE a."organizationId" = $1 AND a."jobId" = $2 AND a."requestKey" = $3 AND a."tool" = 'team' AND a."action" = 'collect' AND a."status" = 'done'`, orgId, jobId, first)
  return helper ? find(helper.id, inner) : null
}

export function resultTools(db: CoworkerDb): ToolDef[] {
  const load = async (ctx: ToolContext, id: string): Promise<{ text: string; reading: boolean; rest: Pick<ToolOutcome, 'label' | 'outsideText'> }> => db.tx(async (q) => {
    const row = await storedResult(q, ctx.orgId, ctx.jobId, id)
    if (!row) throw new NotDoneError('no-such-step')
    // The job already carries the strictest label of everything in it, a helper's too.
    return { text: readable(row.result), reading: row.reading, rest: { label: LABELS[row.label] ?? 'private', outsideText: row.outside } }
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
          const { text, reading, rest } = await load(ctx, a.step)
          const from = Math.min(a.from ?? 0, text.length)
          // Room for the lines around it, so a part is never cut a second time.
          const to = partEnd(text, from, (ctx.shown ?? SHOWN_CHARS) - 200)
          return { result: { step: a.step, from, next: to < text.length ? to : null, size: text.length, text: `\n${text.slice(from, to)}` }, ...rest, ...(reading ? { cover: { again: 'all' as const } } : {}) }
        },
      }),
      find: defineAction({
        returns: all({ found: N, places: list({ where: T, from: maybe(N), text: T }), note: maybe(T) }),
        risk: 'R', args: z.strictObject({ step: step.optional(), words: z.string().trim().min(2).max(200) }),
        describe: 'Find words in what an earlier step of this job brought. Without a step it looks through everything from before: all results, also what coworkers you asked have read, what the person wrote and what you wrote yourself.',
        summary: (a) => `Look for "${a.words}" in ${a.step ? `step ${a.step}` : 'everything from before'}`,
        run: async (a, ctx) => {
          if (!a.step) return everywhere(db, ctx, a.words)
          const { text, reading, rest } = await load(ctx, a.step)
          const places = findPlaces(text, a.words)
          return { result: { step: a.step, found: places.length, places: places.slice(0, MOST_PLACES).map((at) => ({ where: a.step!, from: Math.max(0, at - AROUND), text: text.slice(Math.max(0, at - AROUND), at + AROUND * 2) })), note: null }, ...rest, ...(reading ? { cover: { again: 'all' as const } } : {}) }
        },
      }),
    },
  }]
}

const MOST_SOURCES = 12
/**
 * What a long talk loses when it is folded is seldom a tool result and mostly what the coworker itself had worked out.
 * So its own words and the person's are searched as well. Only this job: never another one, also not of the same person.
 */
async function everywhere(db: CoworkerDb, ctx: ToolContext, words: string): Promise<ToolOutcome> {
  const parts = [...new Set(words.toLowerCase().split(/[^\p{L}\p{M}\p{N}.,/-]+/u).filter((w) => w.length > 1))].slice(0, 6)
  const like = (parts.length > 0 ? parts : [words]).map((w) => `%${w.replace(/[\\%_]/g, '\\$&')}%`)
  const all = await placesOf(db, ctx, words, like, 'ALL')
  // Nothing holds all the words: better places with some of them, marked so, than "there is nothing".
  const long = like.filter((w) => w.length > (/[^\x00-\x7f]/.test(w) ? 4 : 5))
  return all.count > 0 || like.length < 2 || long.length === 0 ? all.outcome(null) : (await placesOf(db, ctx, words, long, 'ANY')).outcome('No place holds all these words. These hold some of them.')
}

async function placesOf(db: CoworkerDb, ctx: ToolContext, words: string, like: readonly string[], how: 'ALL' | 'ANY'): Promise<{ count: number; outcome: (note: string | null) => ToolOutcome }> {
  return db.tx(async (q) => {
    const [job] = await q<{ label: number; outside: boolean }>(`SELECT "label", "sawOutsideText" AS outside FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2`, ctx.orgId, ctx.jobId)
    const rows = await q<{ where: string; value: unknown; reading: boolean }>(
      `SELECT * FROM (
         SELECT 'step ' || "requestKey" || ' (' || "tool" || '.' || "action" || ')' AS "where", "result" AS "value", ${READING} AS reading, "finishedAt" AS "at" FROM "CoworkerAction" a
           WHERE "organizationId" = $1 AND "jobId" = $2 AND "status" = 'done' AND "tool" NOT IN ('results','plan') AND "result"::text ILIKE ${how}($3::text[])
         UNION ALL SELECT 'step ' || a."requestKey" || ':' || b."requestKey" || ' (' || b."tool" || '.' || b."action" || ')', b."result", ${READING.replaceAll('a.', 'b.')}, b."finishedAt" FROM "CoworkerAction" a
           JOIN "CoworkerJob" c ON c."organizationId" = a."organizationId" AND c."id" = a."args"->>'jobId' AND c."parentJobId" = a."jobId"
           JOIN "CoworkerAction" b ON b."organizationId" = c."organizationId" AND b."jobId" = c."id" AND b."status" = 'done' AND b."tool" NOT IN ('results','plan','team')
           WHERE a."organizationId" = $1 AND a."jobId" = $2 AND a."tool" = 'team' AND a."action" = 'collect' AND a."status" = 'done' AND b."result"::text ILIKE ${how}($3::text[])
         UNION ALL SELECT CASE WHEN "role" = 'person' THEN 'the person wrote' ELSE 'you wrote to the person' END, to_jsonb("text"), "role" = 'person', "createdAt" FROM "CoworkerMessage"
           WHERE "organizationId" = $1 AND "jobId" = $2 AND "role" IN ('person','coworker') AND "text" ILIKE ${how}($3::text[])
         UNION ALL SELECT 'you wrote', "answer"->'text', false, "createdAt" FROM "CoworkerModelCall"
           WHERE "organizationId" = $1 AND "jobId" = $2 AND "status" = 'done' AND "requestKey" ~ '^t[0-9]+b?$' AND "answer"->>'text' ILIKE ${how}($3::text[])
       ) x ORDER BY "at" DESC LIMIT ${MOST_SOURCES}`,
      ctx.orgId, ctx.jobId, like,
    )
    const found = rows.flatMap((r) => { const text = readable(r.value); return (how === 'ALL' ? findPlaces(text, words) : somePlaces(text, words)).slice(0, 2).map((at) => ({ where: r.where, reading: r.reading, from: null, text: text.slice(Math.max(0, at - AROUND), at + AROUND * 2) })) })
    const once = found.filter((f, i) => found.findIndex((g) => g.text === f.text) === i)
    const places = once.slice(0, MOST_PLACES)
    return { count: once.length, outcome: (note) => ({ result: { found: once.length, places: places.map(({ reading: _r, ...p }) => p), note: once.length > 0 ? note : null }, cover: { again: places.flatMap((p, i) => (p.reading ? [i] : [])) }, label: LABELS[job?.label ?? 0] ?? 'private', outsideText: job?.outside ?? true }) }
  })
}

/** Where the longest of the words stands: the short ones stand everywhere. */
function somePlaces(text: string, words: string): number[] {
  const parts = [...new Set(words.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w.length > (/[^\x00-\x7f]/.test(w) ? 2 : 3)))].sort((a, b) => b.length - a.length)
  for (const w of parts) { const at = findPlaces(text, w); if (at.length > 0) return at }
  return []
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
