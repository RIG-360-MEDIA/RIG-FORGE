/**
 * "Tell me when this changes" (T05), kept as repeating rows of their own kind. What a look found is written down once,
 * and the person hears it or their job starts. What the job does is only ever the person's own words: what stood on the
 * page, in the folder or in the mail goes along as information.
 */
import { randomUUID } from 'node:crypto'

import { z } from 'zod'

import type { CoworkerDb, Query } from './db'
import { coworkerFor } from './mates'
import { note as ring } from './notify'
import type { Person } from './passkeys'
import { appendRecord, cutText } from './record'
import { mayWorkOn, startJob } from './start'
import { lookInWords, nextLook, type LookRule } from './when'

export const WATCH_KINDS = ['page', 'folder', 'mail'] as const
/** With which tool each is looked at: closed or switched off there, it is not watched either. */
export const READS: Readonly<Record<(typeof WATCH_KINDS)[number], string>> = { page: 'web', folder: 'pc', mail: 'mail' }
const then = z.enum(['tell', 'job'])
export const watchSchema = z.discriminatedUnion('what', [
  z.object({ what: z.literal('page'), address: z.string(), title: z.string(), words: z.array(z.string()), then }),
  z.object({ what: z.literal('folder'), folder: z.string(), computer: z.string().optional(), then }),
  // Anybody can write any name into an email. A job starts from one only through mail-starts.ts, which asks who really sent it.
  z.object({ what: z.literal('mail'), from: z.string(), then: z.literal('tell') }),
])
export type Watch = z.infer<typeof watchSchema>
/** What one look found. All of it is outside text. */
export interface News {
  what: Watch['what']; where: string; title: string
  added: string[]; gone: string[]; links: Array<{ text: string; address: string }>
  files: Array<{ path: string; bytes: number }>; mails: Array<{ id: string; from: string; subject: string; date: string }>
}
export interface WatchRow { id: string; organizationId: string; userId: string; projectId: string | null; coworkerId: string; modelId: string; goal: string }
export type WatchFailure = 'too-many-watches' | 'already-watched' | 'no-such-coworker' | 'no-such-model' | 'no-such-project' | 'empty'

const [MAX_PER_PERSON, MAX_PER_FIRM] = [20, 300]
/** Jobs a day that start because something changed. More are not started: the person hears of it instead. */
export const STARTS_A_DAY = 50
const STOP_AFTER = 5
const NEWS_DAYS = 90
const DAY = 86_400_000

export const whereOf = (w: Watch): string => (w.what === 'page' ? w.address : w.what === 'folder' ? w.folder : w.from)
/** A name for the bell. A title is outside text, so it is short and stands in quotes. */
export const nameOf = (w: Watch): string => (w.what === 'page' ? `the page "${cutText(w.title || w.address, 80)}"` : w.what === 'folder' ? `the folder ${cutText(w.folder, 80)}` : `mail from ${w.from}`)
const linkOf = (id: string, more = ''): string => `/dashboard/coworkers?repeat=${encodeURIComponent(id)}${more}`
const same = (a: Watch, b: Watch): boolean => a.what === b.what && whereOf(a).toLowerCase() === whereOf(b).toLowerCase() && a.then === b.then

export class Watches {
  private readonly now: () => number
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) { this.now = cfg.now ?? Date.now }

  /** `state`: what it looks like now. The first look was made before this is called. */
  async create(who: Person, a: { watch: Watch; state: unknown; task: string; rule: LookRule; coworkerId: string; modelId: string; projectId: string | null }): Promise<{ ok: true; id: string; nextAt: Date } | { ok: false; why: WatchFailure }> {
    if (a.watch.then === 'job' && a.task.trim() === '') return { ok: false, why: 'empty' }
    const now = new Date(this.now())
    const nextAt = nextLook(a.rule, now)
    return this.cfg.db.tx(async (q) => {
      if (!(await coworkerFor(q, who, a.coworkerId))) return { ok: false as const, why: 'no-such-coworker' as const }
      await q(`SELECT pg_advisory_xact_lock(7209, hashtext($1))::text`, `${who.orgId}\n${who.userId}`)
      if ((await q(`SELECT 1 AS x FROM "CoworkerModel" WHERE "organizationId" IN ($1, '*') AND "id" = $2 AND "enabled"`, who.orgId, a.modelId)).length === 0) return { ok: false as const, why: 'no-such-model' as const }
      if (a.projectId && !(await mayWorkOn(q, who, a.projectId))) return { ok: false as const, why: 'no-such-project' as const }
      const all = await q<{ userId: string; watch: unknown }>(`SELECT "userId","watch" FROM "CoworkerSchedule" WHERE "organizationId" = $1 AND "kind" = ANY($2::text[]) AND "status" <> 'ended'`, who.orgId, [...WATCH_KINDS])
      const mine = all.filter((x) => x.userId === who.userId)
      if (mine.length >= MAX_PER_PERSON || all.length >= MAX_PER_FIRM) return { ok: false as const, why: 'too-many-watches' as const }
      if (mine.some((m) => { const w = watchSchema.safeParse(m.watch); return w.success && same(w.data, a.watch) })) return { ok: false as const, why: 'already-watched' as const }
      const [id, goal] = [randomUUID(), a.watch.then === 'job' ? a.task.trim() : `Tell me when there is something new: ${whereOf(a.watch)}`]
      await q(
        `INSERT INTO "CoworkerSchedule" ("id","organizationId","userId","projectId","kind","coworkerId","modelId","goal","rule","needsComputer","status","nextAt","lastAt","createdAt","watch","state")
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::boolean,'on',$11::timestamptz,$12::timestamptz,$12::timestamptz,$13::jsonb,$14::jsonb)`,
        id, who.orgId, who.userId, a.projectId, a.watch.what, a.coworkerId, a.modelId, goal, JSON.stringify(a.rule), a.watch.what === 'folder', nextAt.toISOString(), now.toISOString(), JSON.stringify(a.watch), JSON.stringify(a.state),
      )
      await appendRecord(q, { orgId: who.orgId, event: 'watch-made', jobId: null, actorId: who.userId, summary: `${lookInWords(a.rule)}: ${goal}` }, now)
      return { ok: true as const, id, nextAt }
    })
  }

  /** What started this job. Only its own person's, and only for this job. */
  async newsFor(who: Person, jobId: string): Promise<{ at: Date; body: News } | null> {
    const [n] = await this.cfg.db.tx((q) => q<{ at: Date; body: News }>(`SELECT "at","body" FROM "CoworkerNews" WHERE "organizationId" = $1 AND "userId" = $2 AND "jobId" = $3`, who.orgId, who.userId, jobId))
    return n ?? null
  }

  async clean(): Promise<void> {
    await this.cfg.db.tx((q) => q(`DELETE FROM "CoworkerNews" WHERE "at" < $1::timestamptz`, new Date(this.now() - NEWS_DAYS * DAY).toISOString()))
  }
}

const BECAUSE: Record<Watch['what'], (w: string) => string> = { page: (w) => `the page ${w} has changed`, folder: (w) => `a new file came into the folder ${w}`, mail: (w) => `a new email from ${w} came` }
const HELD: Record<string, string> = {
  'too-many-today': `No job was started: ${STARTS_A_DAY} have started today already.`, 'too-many-jobs': 'No job was started: too many of your jobs are still open.',
  'failed-many-times': 'No job was started: the last five did not work. Look at them, or make the watch again.',
}

/** Writes down what was found and starts the job or rings the bell, all at once. A second call for the same look does nothing. */
export async function announce(q: Query, s: WatchRow, w: Watch, found: { news: News; line: string }, turn: Date, now: Date): Promise<void> {
  const [who, id] = [{ orgId: s.organizationId, userId: s.userId }, randomUUID()]
  const mine = await q(
    `INSERT INTO "CoworkerNews" ("id","organizationId","userId","scheduleId","turn","body","line","at") VALUES ($1,$2,$3,$4,$5::timestamptz,$6::jsonb,$7,$8::timestamptz) ON CONFLICT ("scheduleId","turn") DO NOTHING RETURNING "id"`,
    id, who.orgId, who.userId, s.id, turn.toISOString(), JSON.stringify(found.news), found.line, now.toISOString(),
  )
  if (mine.length === 0) return
  const held = w.then === 'job' ? await begin(q, s, w, id, turn, now) : null
  if (w.then === 'job' && held === null) return // the job rings by itself when it is ready
  if (held) await q(`UPDATE "CoworkerNews" SET "held" = $2 WHERE "id" = $1`, id, held)
  // One unread note for each watch. What was not read yet stands under the new line.
  const link = held === 'too-many-today' ? '/dashboard/coworkers?repeat=today' : linkOf(s.id, '&news=1')
  const [old] = await q<{ body: string | null }>(`SELECT "body" FROM "Notification" WHERE "organizationId" = $1 AND "userId" = $2 AND "linkTo" = $3 AND NOT "read" LIMIT 1`, who.orgId, who.userId, link)
  const lines = [`${found.line}${held ? ` ${HELD[held] ?? 'The job could not be started. Look at this watch.'}` : ''}`, ...(held === 'too-many-today' ? [] : (old?.body ?? '').split('\n').filter(Boolean))]
  await ring(q, who, 'ADMIN_MESSAGE', `New: ${nameOf(w)}`, lines.slice(0, 4).join('\n'), link, now)
}

/** null: a job was started. Else the reason why not. */
async function begin(q: Query, s: WatchRow, w: Watch, newsId: string, turn: Date, now: Date): Promise<string | null> {
  const who = { orgId: s.organizationId, userId: s.userId }
  await q(`SELECT pg_advisory_xact_lock(7231, hashtext($1))::text`, `${who.orgId}\n${who.userId}`)
  const [today] = await q<{ n: number }>(`SELECT count(*)::int AS n FROM "CoworkerNews" WHERE "organizationId" = $1 AND "userId" = $2 AND "jobId" IS NOT NULL AND "at" > $3::timestamptz`, who.orgId, who.userId, new Date(now.getTime() - DAY).toISOString())
  if (today!.n >= STARTS_A_DAY) return 'too-many-today'
  const last = await q<{ status: string }>(`SELECT "status" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "scheduleId" = $2 ORDER BY "createdAt" DESC LIMIT ${STOP_AFTER}`, who.orgId, s.id)
  if (last.length === STOP_AFTER && last.every((j) => j.status === 'failed')) return 'failed-many-times'
  const goal = `${s.goal}\n\nThis job started because ${BECAUSE[w.what](whereOf(w))}. First see what is new with watch.news.`
  const r = await startJob(q, who, { goal, coworkerId: s.coworkerId, modelId: s.modelId, projectId: s.projectId, turn: { scheduleId: s.id, dueAt: turn } }, now)
  if (!r.ok) return r.why
  await q(`UPDATE "CoworkerNews" SET "jobId" = $2 WHERE "id" = $1`, newsId, r.id)
  return null
}
