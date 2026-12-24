/**
 * A board of cards for work that takes days, such as a tender: which card needs which, what each one is to bring, and
 * what the person did with it. Only the person starts, accepts, sends back, moves, changes and stops. The program starts
 * the jobs (board-round.ts); no model ever decides that a card is done.
 */
import { randomUUID } from 'node:crypto'
import { z } from 'zod'

import { MAX_MESSAGE, say } from './chat'
import type { CoworkerDb, Query } from './db'
import { coworkerFor } from './mates'
import type { Person } from './passkeys'
import { appendRecord, cutText } from './record'
import { mayWorkOn, OPEN } from './start'
import { STOPPED_BY_PERSON, stopTree } from './stop'

export const MAX_CARDS = 40
const MAX_OPEN_BOARDS = 10
export const TRIES = 3
const DAY = /^20\d\d-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/
const line = (max: number) => z.string().trim().min(1).max(max)
export const cardSchema = z.strictObject({
  title: line(120), task: line(4000).describe('The whole task, so that it can be done without seeing the other cards'),
  needs: z.array(z.number().int().min(1).max(MAX_CARDS)).max(MAX_CARDS).default([]).describe('Numbers of the cards that must be accepted first; the first card is 1'),
  coworker: z.string().max(60).nullable().optional().describe('Id of the coworker who does it; empty: the one of the board'),
  notBefore: z.string().regex(DAY).nullable().optional().describe('Day before which it must not start, as 2027-01-31'),
})
export const boardSchema = z.strictObject({ goal: line(500), doneWhen: line(500).nullable().optional(), cards: z.array(cardSchema).min(1).max(MAX_CARDS) })
export type CardInput = z.infer<typeof cardSchema>
export type BoardInput = z.infer<typeof boardSchema> & { coworkerId: string; modelId: string; projectId?: string | null; perDay?: number }

export type BoardState = 'proposed' | 'on' | 'paused' | 'ready' | 'done' | 'stopped'
export type CardState = 'todo' | 'working' | 'check' | 'done' | 'stuck' | 'dropped'
export interface BoardRow { id: string; organizationId: string; userId: string; goal: string; doneWhen: string | null; projectId: string | null; coworkerId: string; modelId: string; perDay: number; state: BoardState; fromOutside: boolean; label: number; createdAt: Date }
export interface CardRow { boardId: string; no: number; place: number; title: string; task: string; needs: number[]; coworkerId: string | null; notBefore: string | null; state: CardState; tries: number; jobId: string | null; why: string | null; note: string | null }
export type BoardFault = 'empty' | 'needs-a-card-that-is-not-there' | 'cards-wait-for-each-other' | 'no-such-coworker' | 'no-such-model' | 'no-such-project' | 'too-many-boards' | 'too-many-cards' | 'not-found' | 'not-now' | 'others-need-it'
export type BoardResult = { ok: true } | { ok: false; why: BoardFault }

/** null: fine. A card can only need cards that are there, and never itself, not even round a corner. */
export function needsFault(cards: ReadonlyArray<{ no: number; needs: readonly number[] }>): BoardFault | null {
  const left = new Map(cards.map((c) => [c.no, new Set(c.needs)]))
  if (cards.some((c) => c.needs.some((n) => !left.has(n)))) return 'needs-a-card-that-is-not-there'
  for (;;) {
    const free = [...left].filter(([, needs]) => needs.size === 0).map(([no]) => no)
    if (free.length === 0) return left.size === 0 ? null : 'cards-wait-for-each-other'
    for (const no of free) { left.delete(no); for (const needs of left.values()) needs.delete(no) }
  }
}

const lockBoard = async (q: Query, who: Person, id: string): Promise<BoardRow | null> => (await q<BoardRow>(`SELECT * FROM "CoworkerBoard" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3 FOR UPDATE`, who.orgId, who.userId, id))[0] ?? null
export const cardsOf = (q: Query, boardId: string): Promise<CardRow[]> => q<CardRow>(`SELECT * FROM "CoworkerBoardCard" WHERE "boardId" = $1 ORDER BY "place", "no"`, boardId)
const no = (why: BoardFault): { ok: false; why: BoardFault } => ({ ok: false, why })
const NOW_OPEN: readonly BoardState[] = ['on', 'paused', 'proposed', 'ready']

async function whoCan(q: Query, who: Person, ids: ReadonlyArray<string | null | undefined>): Promise<boolean> {
  for (const id of new Set(ids)) if (id && !(await coworkerFor(q, who, id))) return false
  return true
}

/** `from`: a coworker proposes it out of a job. Then nothing starts before the person has pressed. */
export async function makeBoard(q: Query, who: Person, a: BoardInput, now: Date, from: { jobId: string; outside: boolean; label: number } | null = null): Promise<{ ok: true; id: string } | { ok: false; why: BoardFault }> {
  const cards = a.cards.map((c, i) => ({ ...c, no: i + 1, needs: [...new Set(c.needs)] }))
  if (cards.length === 0 || a.goal.trim() === '') return no('empty')
  if (cards.length > MAX_CARDS) return no('too-many-cards')
  const fault = needsFault(cards)
  if (fault) return no(fault)
  if (!(await whoCan(q, who, [a.coworkerId, ...cards.map((c) => c.coworker)]))) return no('no-such-coworker')
  if ((await q(`SELECT 1 AS x FROM "CoworkerModel" WHERE "organizationId" IN ($1, '*') AND "id" = $2 AND "enabled" LIMIT 1`, who.orgId, a.modelId)).length === 0) return no('no-such-model')
  if (a.projectId && !(await mayWorkOn(q, who, a.projectId))) return no('no-such-project')
  await q(`SELECT pg_advisory_xact_lock(7248, hashtext($1))::text`, `${who.orgId}\n${who.userId}`)
  if ((await q(`SELECT 1 AS x FROM "CoworkerBoard" WHERE "organizationId" = $1 AND "userId" = $2 AND "state" = ANY($3::text[])`, who.orgId, who.userId, NOW_OPEN)).length >= MAX_OPEN_BOARDS) return no('too-many-boards')
  const id = randomUUID()
  await q(
    `INSERT INTO "CoworkerBoard" ("id","organizationId","userId","goal","doneWhen","projectId","coworkerId","modelId","perDay","state","fromJobId","fromOutside","label","createdAt") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::smallint,$10,$11,$12::boolean,$13::smallint,$14::timestamptz)`,
    id, who.orgId, who.userId, a.goal.trim(), a.doneWhen?.trim() || null, a.projectId ?? null, a.coworkerId, a.modelId, Math.min(50, Math.max(1, Math.round(a.perDay ?? 10))), from ? 'proposed' : 'on', from?.jobId ?? null, from?.outside ?? false, from?.label ?? 0, now.toISOString())
  for (const c of cards) await putCard(q, id, c.no, c.no, c)
  await appendRecord(q, { orgId: who.orgId, event: from ? 'board-proposed' : 'board-made', jobId: from?.jobId ?? null, actorId: who.userId, summary: `${cards.length} cards: ${cutText(a.goal, 150)}` }, now)
  return { ok: true, id }
}
const putCard = (q: Query, boardId: string, cardNo: number, place: number, c: CardInput): Promise<unknown> => q(
  `INSERT INTO "CoworkerBoardCard" ("boardId","no","place","title","task","needs","coworkerId","notBefore") VALUES ($1,$2::int,$3::int,$4,$5,$6::int[],$7,$8)`, boardId, cardNo, place, c.title.trim(), c.task.trim(), [...new Set(c.needs)], c.coworker || null, c.notBefore ?? null)

/** One change of the board by its own person. Everything the driver does waits meanwhile, so the two never cross. */
async function change(q: Query, who: Person, id: string, states: readonly BoardState[], now: Date, what: string, run: (b: BoardRow, cards: CardRow[]) => Promise<BoardFault | null>): Promise<BoardResult> {
  const b = await lockBoard(q, who, id)
  if (!b) return no('not-found')
  if (!states.includes(b.state)) return no('not-now')
  const fault = await run(b, await cardsOf(q, id))
  if (fault) return no(fault)
  await appendRecord(q, { orgId: who.orgId, event: `board-${what.split(' ')[0]}`, jobId: null, actorId: who.userId, summary: `${what}: ${cutText(b.goal, 120)}` }, now)
  return { ok: true }
}
export const setState = (q: Query, id: string, state: BoardState, now: Date): Promise<unknown> => q(`UPDATE "CoworkerBoard" SET "state" = $2, "endedAt" = CASE WHEN $2 IN ('done','stopped') THEN $3::timestamptz END WHERE "id" = $1`, id, state, now.toISOString())
export const setCard = (q: Query, id: string, cardNo: number, state: CardState, now: Date, why: string | null = null): Promise<unknown> => q(`UPDATE "CoworkerBoardCard" SET "state" = $3, "why" = $4, "endedAt" = CASE WHEN $3 IN ('done','dropped') THEN $5::timestamptz END WHERE "boardId" = $1 AND "no" = $2::int`, id, cardNo, state, why, now.toISOString())

export const startBoard = (q: Query, who: Person, id: string, now: Date): Promise<BoardResult> => change(q, who, id, ['proposed', 'paused'], now, 'started', async () => { await setState(q, id, 'on', now); return null })
/** What runs now is done to its end; nothing new begins. */
export const pauseBoard = (q: Query, who: Person, id: string, now: Date): Promise<BoardResult> => change(q, who, id, ['on'], now, 'paused', async () => { await setState(q, id, 'paused', now); return null })
/** The card that runs is stopped too. What was brought stays. */
export const stopBoard = (q: Query, who: Person, id: string, now: Date): Promise<BoardResult> => change(q, who, id, NOW_OPEN, now, 'stopped', async (_b, cards) => {
  for (const c of cards.filter((x) => x.state === 'working' && x.jobId)) { await stopTree(q, who.orgId, c.jobId!, { reason: STOPPED_BY_PERSON, by: who.userId, now, ownerId: who.userId }); await setCard(q, id, c.no, 'stuck', now, STOPPED_BY_PERSON) }
  await setState(q, id, 'stopped', now)
  return null
})
/** Every card is accepted, and the person agrees that the goal is reached. */
export const finishBoard = (q: Query, who: Person, id: string, now: Date): Promise<BoardResult> => change(q, who, id, ['ready'], now, 'done', async () => { await setState(q, id, 'done', now); return null })
export const setPerDay = (q: Query, who: Person, id: string, perDay: number, now: Date): Promise<BoardResult> => change(q, who, id, NOW_OPEN, now, `pace ${perDay} a day`, async () => {
  if (!Number.isInteger(perDay) || perDay < 1 || perDay > 50) return 'empty'
  await q(`UPDATE "CoworkerBoard" SET "perDay" = $2::smallint WHERE "id" = $1`, id, perDay)
  return null
})

const oneCard = (q: Query, who: Person, id: string, cardNo: number, now: Date, what: string, run: (c: CardRow, cards: CardRow[], b: BoardRow) => Promise<BoardFault | null>): Promise<BoardResult> => change(q, who, id, NOW_OPEN, now, `${what} ${cardNo}`, async (b, cards) => {
  const c = cards.find((x) => x.no === cardNo && x.state !== 'dropped')
  return c ? run(c, cards, b) : 'not-found'
})
const jobIsOpen = async (q: Query, orgId: string, jobId: string | null): Promise<boolean> => jobId !== null && (await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "status" = ANY($3::text[])`, orgId, jobId, OPEN)).length > 0

/** The person has looked at the result. Only now may the cards that need it begin. */
export const acceptCard = (q: Query, who: Person, id: string, cardNo: number, now: Date): Promise<BoardResult> => oneCard(q, who, id, cardNo, now, 'accepted', async (c) => {
  if (c.state !== 'check' || (await jobIsOpen(q, who.orgId, c.jobId))) return 'not-now'
  await setCard(q, id, c.no, 'done', now)
  return null
})
/** Tried three times, or stopped: once more from the start. */
export const retryCard = (q: Query, who: Person, id: string, cardNo: number, now: Date): Promise<BoardResult> => oneCard(q, who, id, cardNo, now, 'again', async (c) => {
  if (c.state !== 'stuck') return 'not-now'
  await q(`UPDATE "CoworkerBoardCard" SET "state" = 'todo', "tries" = 0, "why" = NULL WHERE "boardId" = $1 AND "no" = $2::int`, id, c.no)
  return null
})
/** To another place in the line, counted from 1. What it needs still comes first. */
export const moveCard = (q: Query, who: Person, id: string, cardNo: number, place: number, now: Date): Promise<BoardResult> => oneCard(q, who, id, cardNo, now, 'moved', async (c, cards) => {
  const rest = cards.filter((x) => x.no !== c.no)
  const at = Math.min(Math.max(1, Math.round(place)), cards.length) - 1
  const order = [...rest.slice(0, at), c, ...rest.slice(at)].map((x) => x.no)
  await q(`UPDATE "CoworkerBoardCard" c SET "place" = x.p FROM unnest($2::int[]) WITH ORDINALITY AS x(no, p) WHERE c."boardId" = $1 AND c."no" = x.no`, id, order)
  return null
})
/** Only what has not begun. A card that runs or was looked at is what it was. */
export const changeCard = (q: Query, who: Person, id: string, cardNo: number, a: CardInput, now: Date): Promise<BoardResult> => oneCard(q, who, id, cardNo, now, 'changed', async (c, cards) => {
  if (c.state !== 'todo' && c.state !== 'stuck') return 'not-now'
  const live = cards.filter((x) => x.state !== 'dropped')
  const fault = needsFault(live.map((x) => (x.no === c.no ? { no: x.no, needs: a.needs } : x)))
  if (fault) return fault
  if (!(await whoCan(q, who, [a.coworker]))) return 'no-such-coworker'
  await q(`UPDATE "CoworkerBoardCard" SET "title" = $3, "task" = $4, "needs" = $5::int[], "coworkerId" = $6, "notBefore" = $7, "state" = 'todo', "tries" = 0, "why" = NULL WHERE "boardId" = $1 AND "no" = $2::int`, id, c.no, a.title.trim(), a.task.trim(), [...new Set(a.needs)], a.coworker || null, a.notBefore ?? null)
  return null
})
export const addCard = (q: Query, who: Person, id: string, a: CardInput, now: Date): Promise<BoardResult> => change(q, who, id, NOW_OPEN, now, 'card added', async (b, cards) => {
  if (cards.length >= MAX_CARDS) return 'too-many-cards'
  const next = Math.max(...cards.map((c) => c.no)) + 1
  const fault = needsFault([...cards.filter((x) => x.state !== 'dropped'), { no: next, needs: a.needs }])
  if (fault) return fault
  if (!(await whoCan(q, who, [a.coworker]))) return 'no-such-coworker'
  await putCard(q, id, next, Math.max(...cards.map((c) => c.place)) + 1, a)
  if (b.state === 'ready') await setState(q, id, 'on', now)
  return null
})
/** Not while another card needs it: the person decides first what that one shall need instead. */
export const dropCard = (q: Query, who: Person, id: string, cardNo: number, now: Date): Promise<BoardResult> => oneCard(q, who, id, cardNo, now, 'dropped', async (c, cards) => {
  if (c.state === 'working') return 'not-now'
  if (cards.some((x) => x.state !== 'dropped' && x.needs.includes(c.no))) return 'others-need-it'
  await setCard(q, id, c.no, 'dropped', now)
  return null
})

/** Not good yet: the person's words go into the same talk, so the coworker still knows everything it did. */
export async function sendBack(db: CoworkerDb, who: Person, id: string, cardNo: number, words: string, now: Date): Promise<BoardResult> {
  const text = words.trim()
  if (text === '' || text.length > MAX_MESSAGE) return no('empty')
  const card = await db.tx(async (q) => { const b = await lockBoard(q, who, id); return b && NOW_OPEN.includes(b.state) ? (await cardsOf(q, id)).find((c) => c.no === cardNo) ?? null : null })
  if (!card) return no('not-found')
  if (card.state !== 'check' || !card.jobId) return no('not-now')
  const said = await say(db, who, card.jobId, text, now)
  if (!said.ok && said.why === 'too-many-jobs') return no('not-now')
  // The talk is too old or too long to go on: a new job begins, and is told what was wrong.
  return db.tx((q) => oneCard(q, who, id, cardNo, now, 'sent-back', async (c) => {
    if (c.state !== 'check') return null
    await q(`UPDATE "CoworkerBoardCard" SET "state" = $3, "why" = NULL, "note" = $4 WHERE "boardId" = $1 AND "no" = $2::int`, id, c.no, said.ok ? 'working' : 'todo', text.slice(0, 2000))
    return null
  }))
}
