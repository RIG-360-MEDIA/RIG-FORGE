/** What a person sees of a board, and of any job with helpers: one line for each coworker, what it does now and what it did last. */
import { cardsOf, type BoardRow, type BoardState, type CardState } from './board'
import type { Query } from './db'
import { namesFor } from './mates'
import type { Person } from './passkeys'
import { cutText } from './record'
import { indiaDate } from './when'

export interface WorkerLine { jobId: string; /** 0 for the one that leads. */ depth: number; coworker: string; coworkerId: string; task: string; status: string; reason: string | null; /** From the record, never from the model. */ lastStep: string | null; lastAt: Date | null; steps: number; needsYes: number }
/** The job and every helper under it, in the order they were asked. Empty: not this person's. */
export async function workersOf(q: Query, who: Person, jobId: string): Promise<WorkerLine[]> {
  const rows = await q<Omit<WorkerLine, 'coworker'>>(
    `WITH RECURSIVE tree AS (
       SELECT j."id", 0 AS "depth", ARRAY[extract(epoch FROM j."createdAt")::float8] AS "path" FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."id" = $2 AND j."userId" = $3 AND j."parentJobId" IS NULL
       UNION ALL SELECT c."id", t."depth" + 1, t."path" || extract(epoch FROM c."createdAt")::float8 FROM "CoworkerJob" c JOIN tree t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1 AND NOT c."quiet" AND t."depth" < 6)
     SELECT j."id" AS "jobId", t."depth", j."coworkerId", j."goal" AS "task", j."status", j."statusReason" AS "reason", s."summary" AS "lastStep", s."at" AS "lastAt", j."steps",
       (SELECT count(*)::int FROM "CoworkerAction" a WHERE a."organizationId" = $1 AND a."jobId" = j."id" AND a."status" = 'waiting' AND a."tool" <> 'team') AS "needsYes"
     FROM tree t JOIN "CoworkerJob" j ON j."organizationId" = $1 AND j."id" = t."id"
     LEFT JOIN LATERAL (SELECT a."summary", COALESCE(a."finishedAt", a."createdAt") AS "at" FROM "CoworkerAction" a WHERE a."organizationId" = $1 AND a."jobId" = j."id" AND NOT (a."tool" = 'plan' AND a."action" = 'tick') AND a."tool" <> 'results' ORDER BY a."createdAt" DESC, length(a."requestKey") DESC, a."requestKey" DESC LIMIT 1) s ON true
     ORDER BY t."path", j."id" LIMIT 60`, who.orgId, jobId, who.userId)
  const nameOf = await namesFor(q, who.orgId)
  return rows.map((r) => ({ ...r, coworker: nameOf(r.coworkerId), task: cutText(r.task.split('\n')[0]!, 160), lastStep: r.lastStep === null ? null : cutText(r.lastStep.replace(/\s+/g, ' '), 160) }))
}

export interface CardView {
  no: number; title: string; task: string; needs: number[]; coworkerId: string; coworker: string; notBefore: string | null; state: CardState; why: string | null; tries: number; jobId: string | null
  /** For a card that has not begun: the cards it waits for, those not yet accepted. */ waitsFor: number[]
  /** The first lines of what it brought. */ result: string | null
  /** While it works. */ workers: WorkerLine[]
}
export interface BoardView { id: string; goal: string; doneWhen: string | null; state: BoardState; projectId: string | null; perDay: number; startedToday: number; cards: CardView[] }

export async function boardView(q: Query, who: Person, id: string, now: Date): Promise<BoardView | null> {
  const [b] = await q<BoardRow>(`SELECT * FROM "CoworkerBoard" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3`, who.orgId, who.userId, id)
  if (!b) return null
  const cards = await cardsOf(q, id)
  const nameOf = await namesFor(q, who.orgId)
  const answers = new Map((await q<{ id: string; answer: string | null }>(`SELECT "id","answer" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = ANY($2::text[])`, who.orgId, cards.flatMap((c) => (c.jobId ? [c.jobId] : [])))).map((j) => [j.id, j.answer]))
  const accepted = new Set(cards.filter((c) => c.state === 'done').map((c) => c.no))
  const [today] = await q<{ n: number }>(`SELECT count(*)::int AS "n" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "standing"->>'kind' = 'board' AND "standing"->>'boardId' = $2 AND "createdAt" >= $3::timestamptz`, who.orgId, id, new Date(`${indiaDate(now.getTime())}T00:00:00+05:30`).toISOString())
  const out: CardView[] = []
  for (const c of cards) {
    const answer = c.jobId && ['check', 'done'].includes(c.state) ? answers.get(c.jobId) ?? null : null
    out.push({
      no: c.no, title: c.title, task: c.task, needs: c.needs, coworkerId: c.coworkerId ?? b.coworkerId, coworker: nameOf(c.coworkerId ?? b.coworkerId), notBefore: c.notBefore, state: c.state, why: c.why, tries: c.tries, jobId: c.jobId,
      waitsFor: c.state === 'todo' ? c.needs.filter((n) => !accepted.has(n)) : [], result: answer === null ? null : cutText(answer.trim(), 600), workers: c.state === 'working' && c.jobId ? await workersOf(q, who, c.jobId) : [],
    })
  }
  return { id: b.id, goal: b.goal, doneWhen: b.doneWhen, state: b.state, projectId: b.projectId, perDay: b.perDay, startedToday: today!.n, cards: out }
}

export interface BoardLine { id: string; goal: string; state: BoardState; cards: number; done: number; toCheck: number; stuck: number; createdAt: Date }
export const boards = (q: Query, who: Person): Promise<BoardLine[]> => q<BoardLine>(
  `SELECT b."id", b."goal", b."state", b."createdAt", (count(c.*) FILTER (WHERE c."state" <> 'dropped'))::int AS "cards", (count(c.*) FILTER (WHERE c."state" = 'done'))::int AS "done", (count(c.*) FILTER (WHERE c."state" = 'check'))::int AS "toCheck", (count(c.*) FILTER (WHERE c."state" = 'stuck'))::int AS "stuck"
   FROM "CoworkerBoard" b JOIN "CoworkerBoardCard" c ON c."boardId" = b."id" WHERE b."organizationId" = $1 AND b."userId" = $2 GROUP BY b."id" ORDER BY (b."state" IN ('done','stopped')), b."createdAt" DESC, b."id" LIMIT 100`, who.orgId, who.userId)
