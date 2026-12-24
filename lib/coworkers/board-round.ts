/**
 * Drives the boards: looks how the card that runs is doing, and starts the next one whose needs were all accepted. One
 * job at a time for each board, never more in a day than the person allowed, and every job is an ordinary one: a send
 * still waits for its own yes. A card that fails three times stops with its reason.
 */
import { cardsOf, setCard, setState, TRIES, type BoardRow, type CardRow } from './board'
import type { CoworkerDb, Query } from './db'
import { tell } from './notify'
import { isOff } from './off'
import type { Person } from './passkeys'
import { appendRecord, cutText } from './record'
import { MAX_GOAL, OPEN, startJob, type StartFailure } from './start'
import { STOPPED_BY_PERSON } from './stop'
import { nameJob } from './title'
import { indiaDate } from './when'

export const boardLink = (id: string): string => `/dashboard/coworkers?board=${encodeURIComponent(id)}`
const MOST_FILES = 10
const MOST_BYTES = 40 * 1024 * 1024
/** Shared by all cards it builds on. */
const RESULT_ROOM = 6000
type StillHere = (q: Query, orgId: string, userId: string) => Promise<boolean>

/** What a job of a card is told besides its task. Fixed on the job at its start. */
export interface BoardTold { kind: 'board'; boardId: string; no: number; goal: string; before: Array<{ card: string; result: string }>; files: number; sentBack: string | null }

/** For the worker, every half minute. How many jobs were started. */
export async function boardRound(db: CoworkerDb, now: Date, stillHere: StillHere): Promise<number> {
  let started = 0
  const on = await db.tx((q) => q<{ id: string }>(`SELECT "id" FROM "CoworkerBoard" WHERE "state" IN ('on','paused') AND ("state" = 'on' OR EXISTS (SELECT 1 FROM "CoworkerBoardCard" c WHERE c."boardId" = "CoworkerBoard"."id" AND c."state" = 'working')) ORDER BY "id" LIMIT 1000`))
  for (const b of on) if (await db.tx((q) => one(q, b.id, now, stillHere))) started += 1
  return started
}

async function one(q: Query, id: string, now: Date, stillHere: StillHere): Promise<boolean> {
  // The person is changing it, or another worker looks at it: the next round will do.
  const [b] = await q<BoardRow>(`SELECT * FROM "CoworkerBoard" WHERE "id" = $1 AND "state" IN ('on','paused') FOR UPDATE SKIP LOCKED`, id)
  if (!b || !(await stillHere(q, b.organizationId, b.userId))) return false
  const cards = await settle(q, b, await cardsOf(q, id), now)
  if (b.state !== 'on' || cards.some((c) => c.state === 'working')) return false
  const live = cards.filter((c) => c.state !== 'dropped')
  if (live.length > 0 && live.every((c) => c.state === 'done')) {
    await setState(q, id, 'ready', now)
    await say(q, b, 'Every card is accepted', b.doneWhen ? `${cutText(b.goal, 120)}. Is this so now: ${cutText(b.doneWhen, 200)}?` : `${cutText(b.goal, 200)}. Is it finished, or is a card missing?`, now)
    return false
  }
  if ((await startedToday(q, b, now)) >= b.perDay) return false
  const accepted = new Set(cards.filter((c) => c.state === 'done').map((c) => c.no))
  const next = live.find((c) => c.state === 'todo' && c.needs.every((n) => accepted.has(n)) && (c.notBefore === null || c.notBefore <= indiaDate(now.getTime())))
  // An admin stopped it: the card waits until they let it work again.
  return next && !(await isOff(q, b.organizationId, next.coworkerId ?? b.coworkerId, b.userId)) ? begin(q, b, next, cards, now) : false
}

/** How the jobs of its cards ended. The person may also have gone on in the talk of a card themself. */
async function settle(q: Query, b: BoardRow, cards: readonly CardRow[], now: Date): Promise<CardRow[]> {
  const jobs = new Map((await q<{ id: string; status: string; statusReason: string | null; outcome: string | null }>(`SELECT "id","status","statusReason","outcome" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = ANY($2::text[])`, b.organizationId, cards.flatMap((c) => (c.jobId ? [c.jobId] : [])))).map((j) => [j.id, j]))
  const out: CardRow[] = []
  for (const c of cards) {
    const j = c.jobId ? jobs.get(c.jobId) : undefined
    const to = !j || !['working', 'check', 'stuck'].includes(c.state) ? null : after(c, j)
    if (!to || to.state === c.state) { out.push(c); continue }
    await q(`UPDATE "CoworkerBoardCard" SET "tries" = $3::smallint WHERE "boardId" = $1 AND "no" = $2::int`, b.id, c.no, to.tries)
    await setCard(q, b.id, c.no, to.state, now, to.why)
    if (to.state === 'check') await say(q, b, `"${cutText(c.title, 70)}" is finished`, to.why ? `${to.why} Look at it, then accept it or send it back.` : 'Look at it, then accept it or send it back.', now)
    if (to.state === 'stuck') await say(q, b, `"${cutText(c.title, 70)}" could not be done`, to.why ?? 'No reason was given.', now, true)
    out.push({ ...c, ...to })
  }
  return out
}

/** Pure: where a card stands after what its job did. */
export function after(c: Pick<CardRow, 'state' | 'tries'>, j: { status: string; statusReason: string | null; outcome: string | null }): { state: CardRow['state']; tries: number; why: string | null } | null {
  if (OPEN.includes(j.status)) return { state: 'working', tries: c.tries, why: null }
  if (c.state !== 'working') return null
  if (j.status === 'done') return { state: 'check', tries: c.tries, why: j.outcome === 'partly' ? 'A part of it is not done.' : null }
  if (j.status === 'stopped' && j.statusReason === STOPPED_BY_PERSON) return { state: 'stuck', tries: c.tries, why: STOPPED_BY_PERSON }
  const tries = c.tries + 1
  const why = (j.statusReason ?? 'No reason was given.').replace(/\s+/g, ' ').slice(0, 300)
  return tries >= TRIES ? { state: 'stuck', tries, why: `Tried ${tries} times. The last time: ${why}` } : { state: 'todo', tries, why }
}

async function startedToday(q: Query, b: BoardRow, now: Date): Promise<number> {
  const day = new Date(`${indiaDate(now.getTime())}T00:00:00+05:30`).toISOString()
  return (await q<{ n: number }>(`SELECT count(*)::int AS "n" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "standing"->>'kind' = 'board' AND "standing"->>'boardId' = $2 AND "createdAt" >= $3::timestamptz`, b.organizationId, b.id, day))[0]!.n
}

/** These will not get better by waiting. */
const FAULT: Partial<Record<StartFailure, string>> = { 'no-such-coworker': 'The coworker of this card is no longer there. Choose another one.', 'no-such-model': 'The model of this board is switched off.', 'no-such-project': 'You no longer have access to the project of this board.', empty: 'The task of this card is empty or too long.' }

async function begin(q: Query, b: BoardRow, c: CardRow, cards: readonly CardRow[], now: Date): Promise<boolean> {
  const who: Person = { orgId: b.organizationId, userId: b.userId }
  const from = cards.filter((x) => c.needs.includes(x.no) && x.jobId)
  const jobs = await q<{ id: string; answer: string | null; label: number; sawOutsideText: boolean }>(`SELECT "id","answer","label","sawOutsideText" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = ANY($2::text[])`, who.orgId, from.map((x) => x.jobId))
  const room = Math.floor(RESULT_ROOM / Math.max(1, from.length))
  const before = from.map((x) => ({ card: x.title, result: cutText((jobs.find((j) => j.id === x.jobId)?.answer ?? '').trim(), room) }))
  const r = await startJob(q, who, {
    goal: c.task.slice(0, MAX_GOAL), coworkerId: c.coworkerId ?? b.coworkerId, modelId: b.modelId, projectId: b.projectId,
    notTyped: { label: Math.max(b.label, 0, ...jobs.map((j) => j.label)), fromOutside: b.fromOutside || jobs.some((j) => j.sawOutsideText) },
  }, now)
  if (!r.ok) {
    const why = FAULT[r.why]
    if (why) { await setCard(q, b.id, c.no, 'stuck', now, why); await say(q, b, `"${cutText(c.title, 70)}" could not begin`, why, now, true) }
    return false
  }
  // What the cards before it made goes along: a letter is checked, a table is filled further.
  const files = await q(
    `INSERT INTO "CoworkerFile" ("id","organizationId","userId","jobId","source","name","type","size","sha256","bytes","text","notes","createdAt","no")
     SELECT gen_random_uuid()::text, f."organizationId", $2, $3, 'coworker', f."name", f."type", f."size", f."sha256", f."bytes", f."text", f."notes", $5::timestamptz, f."n"
     FROM (SELECT x.*, row_number() OVER (ORDER BY x."createdAt", x."no") AS "n", sum(x."size") OVER (ORDER BY x."createdAt", x."no") AS "sum" FROM "CoworkerFile" x WHERE x."organizationId" = $1 AND x."userId" = $2 AND x."jobId" = ANY($4::text[]) AND x."source" = 'coworker' AND NOT x."fleeting" AND octet_length(x."bytes") > 0) f
     WHERE f."n" <= ${MOST_FILES} AND f."sum" <= ${MOST_BYTES} RETURNING "id"`, who.orgId, who.userId, r.id, from.map((x) => x.jobId), now.toISOString())
  const told: BoardTold = { kind: 'board', boardId: b.id, no: c.no, goal: b.goal, before, files: files.length, sentBack: c.note }
  await q(`UPDATE "CoworkerJob" SET "standing" = $3::jsonb WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, r.id, JSON.stringify(told))
  await nameJob(q, who.orgId, r.id, c.title)
  await q(`UPDATE "CoworkerBoardCard" SET "state" = 'working', "jobId" = $3, "why" = NULL WHERE "boardId" = $1 AND "no" = $2::int`, b.id, c.no, r.id)
  await appendRecord(q, { orgId: who.orgId, event: 'job-started-by-board', jobId: r.id, actorId: who.userId, summary: `card ${c.no}: ${cutText(c.title, 100)}` }, now)
  return true
}

const say = (q: Query, b: BoardRow, title: string, body: string, now: Date, bad = false): Promise<void> => tell(q, { orgId: b.organizationId, userId: b.userId }, { title, body, link: boardLink(b.id), bad }, now)
