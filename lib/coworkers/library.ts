/**
 * Documents the firm has learned: a building bylaw, a CAD standard, the tender conditions of a client. Each has an index
 * and, for each chapter, its rules in short sentences with the page they stand on, next to the exact words of every page.
 * A coworker finds the chapter here and then opens the page: a figure or a rule always comes from the page itself.
 */
import type { Query } from './db'
import { pageOf } from './library-split'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import { meanings } from './skill-words'

export type BookState = 'reading' | 'check' | 'in-use' | 'off' | 'stuck'
export interface Point { say: string; page: number }
export interface BookRow { id: string; organizationId: string; userId: string; scope: 'me' | 'firm'; name: string; useWhen: string; fileName: string; pages: number; realPages: boolean; state: BookState; coworkerId: string; modelId: string; fileId: string | null; idleRuns: number; at: Date; usedFrom: Date | null }
export interface PartRow { no: number; chapter: string; piece: number; pieces: number; from: number; to: number; about: string; points: Point[]; state: 'open' | 'done' | 'skipped' }

const ADMIN = `EXISTS (SELECT 1 FROM "User" u WHERE u."id" = $2 AND u."organizationId" = $1 AND u."isActive" AND u."role"::text IN ('ADMIN','SUPER_ADMIN'))`
/** In use, for this person: their own and the firm's. */
export const MAY_USE = `b."organizationId" = $1 AND b."state" = 'in-use' AND (b."scope" = 'firm' OR b."userId" = $2)`
/** Seen on the page: also those still being read, by who asked for it, and by an admin when it is for the firm. */
const MAY_SEE = `b."organizationId" = $1 AND (b."userId" = $2 OR (b."scope" = 'firm' AND (b."state" = 'in-use' OR ${ADMIN})))`
const MAY_DECIDE = `b."organizationId" = $1 AND ((b."scope" = 'me' AND b."userId" = $2) OR (b."scope" = 'firm' AND ${ADMIN}))`

export interface BookLine { id: string; name: string; useWhen: string; scope: 'me' | 'firm'; state: BookState; fileName: string; pages: number; chapters: number; learned: number; skipped: number; mayDecide: boolean; at: Date }
export async function books(q: Query, who: Person): Promise<BookLine[]> {
  const rows = await q<Omit<BookLine, 'chapters' | 'learned' | 'skipped'> & Record<'chapters' | 'learned' | 'skipped', bigint>>(
    `SELECT b."id", b."name", b."useWhen", b."scope", b."state", b."fileName", b."pages", b."at", (${MAY_DECIDE}) AS "mayDecide",
       (SELECT count(*) FROM "CoworkerBookPart" p WHERE p."bookId" = b."id") AS "chapters", (SELECT count(*) FROM "CoworkerBookPart" p WHERE p."bookId" = b."id" AND p."state" = 'done') AS "learned", (SELECT count(*) FROM "CoworkerBookPart" p WHERE p."bookId" = b."id" AND p."state" = 'skipped') AS "skipped"
     FROM "CoworkerBook" b WHERE ${MAY_SEE} ORDER BY lower(b."name"), b."at" DESC, b."id" LIMIT 300`, who.orgId, who.userId)
  return rows.map((r) => ({ ...r, chapters: Number(r.chapters), learned: Number(r.learned), skipped: Number(r.skipped) }))
}

/** With its whole index. null: this person may not see it. */
export async function bookView(q: Query, who: Person, id: string): Promise<{ id: string; name: string; useWhen: string; state: BookState; pages: number; realPages: boolean; parts: PartRow[] } | null> {
  const [b] = await q<BookRow>(`SELECT b.* FROM "CoworkerBook" b WHERE b."id" = $3 AND ${MAY_SEE}`, who.orgId, who.userId, id)
  return b ? { id: b.id, name: b.name, useWhen: b.useWhen, state: b.state, pages: b.pages, realPages: b.realPages, parts: await partsOf(q, b.id) } : null
}
const partsOf = (q: Query, bookId: string): Promise<PartRow[]> => q<PartRow>(`SELECT "no","chapter","piece","pieces","from","to","about","points","state" FROM "CoworkerBookPart" WHERE "bookId" = $1 ORDER BY "no"`, bookId)

/** The yes to a learned document: the person's own, the firm's by an admin. An older one of the same name makes room. */
export async function useBook(q: Query, who: Person, id: string, now: Date): Promise<boolean> {
  const [b] = await q<BookRow>(`SELECT b.* FROM "CoworkerBook" b WHERE b."id" = $3 AND b."state" IN ('check','off') AND ${MAY_DECIDE} FOR UPDATE`, who.orgId, who.userId, id)
  if (!b) return false
  await q(`UPDATE "CoworkerBook" SET "state" = 'off' WHERE "organizationId" = $1 AND "state" = 'in-use' AND "scope" = $2 AND lower("name") = lower($3) AND ("scope" = 'firm' OR "userId" = $4)`, who.orgId, b.scope, b.name, b.userId)
  await q(`UPDATE "CoworkerBook" SET "state" = 'in-use', "usedFrom" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, id, now.toISOString())
  await closeCards(q, who.orgId, id, now)
  await appendRecord(q, { orgId: who.orgId, event: 'document-in-use', jobId: null, actorId: who.userId, summary: b.scope === 'firm' ? `firm: ${b.name}` : 'own document' }, now)
  return true
}
/** Put away: kept, but no coworker finds it. */
export async function putBookAway(q: Query, who: Person, id: string, now: Date): Promise<boolean> {
  const rows = await q<{ scope: string; name: string }>(`UPDATE "CoworkerBook" b SET "state" = 'off' WHERE b."id" = $3 AND b."state" <> 'off' AND ${MAY_DECIDE} RETURNING b."scope", b."name"`, who.orgId, who.userId, id)
  if (!rows[0]) return false
  await closeCards(q, who.orgId, id, now)
  await appendRecord(q, { orgId: who.orgId, event: 'document-put-away', jobId: null, actorId: who.userId, summary: rows[0].scope === 'firm' ? `firm: ${rows[0].name}` : 'own document' }, now)
  return true
}
export async function dropBook(q: Query, who: Person, id: string, now: Date): Promise<boolean> {
  const rows = await q<{ scope: string }>(`DELETE FROM "CoworkerBook" b WHERE b."id" = $3 AND ${MAY_DECIDE} RETURNING b."scope"`, who.orgId, who.userId, id)
  if (!rows[0]) return false
  await closeCards(q, who.orgId, id, now)
  await appendRecord(q, { orgId: who.orgId, event: 'document-deleted', jobId: null, actorId: who.userId, summary: rows[0].scope }, now)
  return true
}
/** Several admins may have the same card: one answer is enough. */
const closeCards = (q: Query, orgId: string, id: string, now: Date): Promise<unknown> => q(`UPDATE "CoworkerOffer" SET "status" = 'gone', "endedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "kind" = 'book' AND "source" = $2 AND "status" = 'open'`, orgId, `book:${id}`, now.toISOString())

// --- looking things up ------------------------------------------------------------------------------------------------

export interface Found { book: string; name: string; chapter: number; title: string; pages: string; points: Point[] }
const FOUND = 6
const POINTS = 3
const pagesOf = (p: { from: number; to: number }): string => (p.from === p.to ? String(p.from) : `${p.from} to ${p.to}`)
const share = (want: readonly string[], has: ReadonlySet<string>): number => want.filter((w) => has.has(w)).length / want.length

/** By meaning, over titles and rules; and by the exact words of the pages when that finds nothing. */
export async function findInBooks(q: Query, who: Person, words: string, only: string | null = null): Promise<Found[]> {
  const rows = await q<PartRow & { book: string; name: string; firm: boolean }>(
    `SELECT p."no", p."chapter", p."piece", p."pieces", p."from", p."to", p."about", p."points", b."id" AS "book", b."name", (b."scope" = 'firm') AS "firm" FROM "CoworkerBookPart" p JOIN "CoworkerBook" b ON b."id" = p."bookId" WHERE ${MAY_USE} AND ($3::text IS NULL OR b."id" = $3) ORDER BY b."usedFrom" DESC, b."id", p."no" LIMIT 5000`, who.orgId, who.userId, only)
  const want = [...new Set(meanings(words))]
  if (want.length === 0) return []
  const scored = rows.map((r) => {
    const points = r.points.map((p) => ({ p, n: share(want, new Set(meanings(p.say))) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n)
    const whole = new Set([...meanings(`${r.name} ${r.chapter} ${r.about}`), ...points.slice(0, 5).flatMap((x) => meanings(x.p.say))])
    return { r, points, score: share(want, whole) + 0.5 * (points[0]?.n ?? 0) + 0.3 * share(want, new Set(meanings(r.chapter))) }
  }).filter((x) => x.score >= 0.5).sort((a, b) => b.score - a.score)
  if (scored.length > 0) return scored.slice(0, FOUND).map(({ r, points }) => ({ book: r.book, name: r.name, chapter: r.no, title: r.chapter, pages: pagesOf(r), points: points.slice(0, POINTS).map((x) => x.p) }))
  const plain = (words.match(/[\p{L}\p{M}\p{N}]{3,}/gu) ?? []).slice(0, 6).map((w) => w.toLowerCase())
  if (plain.length === 0) return []
  const exact = await q<{ no: number; chapter: string; from: number; to: number; book: string; name: string }>(
    `SELECT p."no", p."chapter", p."from", p."to", b."id" AS "book", b."name" FROM "CoworkerBookPart" p JOIN "CoworkerBook" b ON b."id" = p."bookId" WHERE ${MAY_USE} AND ($3::text IS NULL OR b."id" = $3) AND NOT EXISTS (SELECT 1 FROM unnest($4::text[]) w WHERE strpos(lower(p."text"), w) = 0) ORDER BY b."usedFrom" DESC, b."id", p."no" LIMIT ${FOUND}`, who.orgId, who.userId, only, plain)
  return exact.map((r) => ({ book: r.book, name: r.name, chapter: r.no, title: r.chapter, pages: pagesOf(r), points: [] }))
}

export interface Chapter { name: string; title: string; pages: string; about: string; points: Point[]; skipped: boolean }
export async function chapterOf(q: Query, who: Person, book: string, no: number): Promise<Chapter | null> {
  const [r] = await q<PartRow & { name: string }>(`SELECT p.*, b."name" FROM "CoworkerBookPart" p JOIN "CoworkerBook" b ON b."id" = p."bookId" WHERE b."id" = $3 AND p."no" = $4::int AND ${MAY_USE}`, who.orgId, who.userId, book, no)
  return r ? { name: r.name, title: r.chapter, pages: pagesOf(r), about: r.about, points: r.points, skipped: r.state !== 'done' } : null
}

/** The exact words of one page. */
export async function bookPage(q: Query, who: Person, book: string, page: number): Promise<{ name: string; page: number; pages: number; text: string } | null> {
  const rows = await q<{ name: string; pages: number; text: string }>(`SELECT b."name", b."pages", p."text" FROM "CoworkerBookPart" p JOIN "CoworkerBook" b ON b."id" = p."bookId" WHERE b."id" = $3 AND p."from" <= $4::int AND p."to" >= $4::int AND ${MAY_USE} ORDER BY p."no"`, who.orgId, who.userId, book, page)
  if (!rows[0]) return null
  const text = pageOf(rows, page)
  return text === '' ? null : { name: rows[0].name, page, pages: rows[0].pages, text }
}

/** The label a job gets by reading it: the firm's is everybody's work, the person's own is private. */
export async function bookLabel(q: Query, orgId: string, book: string): Promise<'work' | 'private'> {
  return (await q<{ scope: string }>(`SELECT "scope" FROM "CoworkerBook" WHERE "organizationId" = $1 AND "id" = $2`, orgId, book))[0]?.scope === 'firm' ? 'work' : 'private'
}
