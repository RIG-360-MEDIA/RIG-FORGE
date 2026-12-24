/**
 * One small card a week with at most three questions about notes (M13, PJ12). Made by code: notes called wrong twice,
 * notes whose day has passed, two that say the same, and notes nobody used for half a year. The person's own come first;
 * those of a project or the firm are only asked to somebody who may change them. Nothing changes without a press, and
 * each question is asked once, ever.
 */
import { randomUUID } from 'node:crypto'

import type { CoworkerDb, Query } from './db'
import { dayOf, showDay } from './memory-dates'
import { bringBack, endNote } from './memory-end'
import { nearNotes, sameFact } from './memory-near'
import { note } from './notify'
import { memoryOn, TOO_WRONG, type NoteDb, type Notes, type Scope } from './notes'
import type { Person } from './passkeys'

export type WeekKind = 'wrong' | 'ended' | 'same' | 'unused'
export type WeekAnswer = 'forget' | 'keep' | /** Only for `ended`: it is true again, without an end. */ 'still-true' | /** Only for `same`: the older one ends, the newer one stays. */ 'one'
export interface WeekAsk { id: string; kind: WeekKind; question: string; notes: Array<{ id: string; scope: Scope; topic: string; text: string; saidOn: string; until: string | null }>; answers: WeekAnswer[] }

export type Answered = { ok: true } | { ok: false; why: 'already-answered' | 'on-hold' }

const DAY = 86_400_000
const MOST = 3
const UNUSED_DAYS = 180
/** Doubles and unused notes are only worth a question when much was added. */
const MANY_NEW = 20
const MOST_NEW = 60
const ANSWERS: Record<WeekKind, WeekAnswer[]> = { wrong: ['forget', 'keep'], ended: ['keep', 'still-true', 'forget'], same: ['one', 'keep'], unused: ['keep', 'forget'] }
const QUESTION: Record<WeekKind, string> = {
  wrong: 'You said two times that this was wrong. Forget it?', ended: 'The day for this has passed. Is it over?', same: 'Do these two say the same? Then only the newer one stays.', unused: 'Nobody needed this for half a year. Keep it?',
}
const ORDER = Object.keys(QUESTION)
interface AskDb { id: string; kind: WeekKind; notes: string[]; answer: string | null }
/** Notes this person may change: their own, those of projects they lead, and the firm's for an admin. */
const THEIRS = `n."organizationId" = $1 AND n."kind" = 'fact' AND ((n."scope" = 'me' AND n."userId" = $2)
  OR (n."scope" = 'project' AND EXISTS (SELECT 1 FROM "Project" p WHERE p."id" = n."projectId" AND p."organizationId" = $1 AND p."leadId" = $2))
  OR (n."scope" = 'firm' AND EXISTS (SELECT 1 FROM "User" u WHERE u."id" = $2 AND u."organizationId" = $1 AND u."isActive" AND u."role"::text IN ('ADMIN','SUPER_ADMIN'))))`
const NONE_NOW = `NOT EXISTS (SELECT 1 FROM "CoworkerNote" l WHERE l."organizationId" = $1 AND l."kind" = 'fact' AND l."status" = 'kept' AND l."scope" = n."scope" AND l."projectId" IS NOT DISTINCT FROM n."projectId" AND (n."scope" <> 'me' OR l."userId" = n."userId") AND lower(l."topic") = lower(n."topic"))`
const place = (n: NoteDb): string => `${n.scope} ${n.projectId ?? ''}`

export class MemoryWeek {
  private readonly now: () => number
  /** `made`: called once for the questions of a week, in the same step that makes them. */
  constructor(private readonly cfg: { db: CoworkerDb; notes: Pick<Notes, 'forget' | 'markRight'>; now?: () => number; made?: (q: Query, who: Person, now: Date) => Promise<void> }) { this.now = cfg.now ?? Date.now }

  /** The open questions of this week. The first call of a new week chooses them; no question is a normal answer. */
  async card(who: Person): Promise<WeekAsk[]> {
    return this.cfg.db.tx(async (q) => {
      if (!(await memoryOn(q, who))) return []
      await q(`SELECT pg_advisory_xact_lock(7221, hashtext($1))::text`, `${who.orgId}\n${who.userId}`)
      const now = new Date(this.now())
      const had = await q<AskDb & { at: Date }>(`SELECT * FROM "CoworkerMemoryAsk" WHERE "organizationId" = $1 AND "userId" = $2 ORDER BY "at" DESC, "id"`, who.orgId, who.userId)
      const fresh = had.filter((a) => a.at.getTime() > now.getTime() - 7 * DAY)
      if (fresh.length > 0) return this.shown(q, who, fresh.filter((a) => a.answer === null))
      const made: AskDb[] = []
      for (const c of await this.find(q, who, had, had[0]?.at ?? new Date(0), now)) {
        const id = randomUUID()
        await q(`INSERT INTO "CoworkerMemoryAsk" ("id","organizationId","userId","kind","notes","at") VALUES ($1,$2,$3,$4,$5::text[],$6::timestamptz)`, id, who.orgId, who.userId, c.kind, c.notes, now.toISOString())
        made.push({ id, ...c, answer: null })
      }
      if (made.length > 0) await this.cfg.made?.(q, who, now)
      return this.shown(q, who, made)
    })
  }

  async answer(who: Person, id: string, answer: WeekAnswer): Promise<Answered> {
    if (answer === 'forget') {
      const [open] = await this.cfg.db.tx((q) => q<AskDb>(`SELECT * FROM "CoworkerMemoryAsk" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3 AND "answer" IS NULL`, who.orgId, who.userId, id))
      if (!open || !ANSWERS[open.kind].includes(answer)) return { ok: false, why: 'already-answered' }
      // First the note, then the question: while an admin keeps the note, the question stays open.
      const r = await this.cfg.notes.forget(who, open.notes[0]!)
      if (!r.ok && r.why === 'on-hold') return { ok: false, why: 'on-hold' }
    }
    const ask = await this.cfg.db.tx(async (q) => {
      const [a] = await q<AskDb>(`SELECT * FROM "CoworkerMemoryAsk" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3 AND "answer" IS NULL FOR UPDATE`, who.orgId, who.userId, id)
      if (!a || !ANSWERS[a.kind].includes(answer)) return null
      const now = new Date(this.now())
      if (answer === 'one' && !(await endOlder(q, who, a.notes, now))) return null
      if (answer === 'still-true' && !(await bringBack(q, who, a.notes[0]!, now))) return null
      await q(`UPDATE "CoworkerMemoryAsk" SET "answer" = $3 WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, id, answer)
      return a
    })
    if (!ask) return { ok: false, why: 'already-answered' }
    if (ask.kind === 'wrong' && answer === 'keep') await this.cfg.notes.markRight(who, ask.notes[0]!)
    return { ok: true }
  }

  private async find(q: Query, who: Person, had: readonly AskDb[], since: Date, now: Date): Promise<Array<{ kind: WeekKind; notes: string[] }>> {
    const kept = await q<NoteDb & { createdAt: Date }>(`SELECT n.* FROM "CoworkerNote" n WHERE ${THEIRS} AND n."status" = 'kept' ORDER BY (n."scope" = 'me') DESC, n."createdAt" DESC, n."id" LIMIT 1000`, who.orgId, who.userId)
    const ended = await q<NoteDb>(
      `SELECT n.* FROM "CoworkerNote" n WHERE ${THEIRS} AND n."status" = 'old' AND n."endedBy" = 'its-date' AND n."changedAt" > $3::timestamptz AND ${NONE_NOW} ORDER BY (n."scope" = 'me') DESC, n."changedAt" DESC, n."id" LIMIT 10`,
      who.orgId, who.userId, new Date(now.getTime() - 30 * DAY).toISOString())
    const long = now.getTime() - UNUSED_DAYS * DAY
    const added = kept.filter((n) => n.createdAt > since)
    const many = added.length >= MANY_NEW
    const found: Array<{ kind: WeekKind; notes: string[] }> = [
      ...kept.filter((n) => n.wrong >= TOO_WRONG).map((n) => ({ kind: 'wrong' as const, notes: [n.id] })),
      ...ended.map((n) => ({ kind: 'ended' as const, notes: [n.id] })),
      ...(many ? doubles(added.slice(0, MOST_NEW), kept).map((notes) => ({ kind: 'same' as const, notes })) : []),
      // What the person wrote themselves never fades.
      ...(many ? kept.filter((n) => !n.always && n.writtenBy !== 'person' && (n.usedAt ?? n.createdAt).getTime() < long && n.createdAt.getTime() < long).map((n) => ({ kind: 'unused' as const, notes: [n.id] })) : []),
    ]
    // For the firm's and a project's notes one answer is enough: what somebody else was asked is not asked again.
    const others = await q<AskDb>(`SELECT * FROM "CoworkerMemoryAsk" WHERE "organizationId" = $1 AND "notes" && $2::text[]`, who.orgId, [...new Set(found.flatMap((c) => c.notes))])
    const asked = new Set([...had, ...others].map((a) => `${a.kind} ${a.notes.join(' ')}`))
    return found.filter((c) => !asked.has(`${c.kind} ${c.notes.join(' ')}`)).slice(0, MOST)
  }

  /** With the words as they are now. A note that is gone takes its question with it. */
  private async shown(q: Query, who: Person, asks: readonly AskDb[]): Promise<WeekAsk[]> {
    const rows = await q<NoteDb>(`SELECT n.* FROM "CoworkerNote" n WHERE ${THEIRS} AND n."id" = ANY($3::text[]) AND (n."status" = 'kept' OR n."endedBy" IS NOT NULL)`, who.orgId, who.userId, asks.flatMap((a) => a.notes))
    return [...asks].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || (a.id < b.id ? -1 : 1)).flatMap((a) => {
      const notes = a.notes.map((id) => rows.find((n) => n.id === id && (n.status === 'kept') === (a.kind !== 'ended'))).filter((n) => n !== undefined)
      if (notes.length < a.notes.length) return []
      return [{ id: a.id, kind: a.kind, question: QUESTION[a.kind], answers: ANSWERS[a.kind], notes: notes.map((n) => ({ id: n.id, scope: n.scope, topic: n.topic, text: n.text, saidOn: showDay(dayOf(n.saidAt ?? n.changedAt)), until: n.trueUntil ? showDay(dayOf(n.trueUntil)) : null })) }]
    })
  }
}

const ACTIVE_DAYS = 3
const HOUR = 3_600_000
const AT_ONCE = 20
/**
 * The worker makes the questions for whoever was at work here in the last days, and the bell says so once. Somebody who is
 * away is not asked: a question is only there for a week. It looks once an hour, and at each person once a day.
 */
export function weekRound(cfg: { db: CoworkerDb; notes: Pick<Notes, 'forget' | 'markRight'>; now: () => number }): () => Promise<void> {
  const seen = new Map<string, number>()
  let next = 0
  const week = new MemoryWeek({ ...cfg, made: (q, who, now) => note(q, who, 'TASK_DONE', 'A small question about what coworkers remember', 'It takes one press.', '/dashboard/coworkers?week=1', now) })
  return async () => {
    const now = cfg.now()
    if (now < next) return
    const people = await cfg.db.tx((q) => q<Person>(
      `SELECT DISTINCT j."organizationId" AS "orgId", j."userId" FROM "CoworkerJob" j JOIN "User" u ON u."id" = j."userId" AND u."organizationId" = j."organizationId" AND u."isActive"
       WHERE j."createdAt" > $1::timestamptz AND j."parentJobId" IS NULL AND j."checkId" IS NULL AND NOT EXISTS (SELECT 1 FROM "CoworkerMemoryAsk" a WHERE a."organizationId" = j."organizationId" AND a."userId" = j."userId" AND a."at" > $2::timestamptz) ORDER BY 1, 2`,
      new Date(now - ACTIVE_DAYS * DAY).toISOString(), new Date(now - 7 * DAY).toISOString()))
    const key = (p: Person): string => `${p.orgId}\n${p.userId}`
    const due = people.filter((p) => (seen.get(key(p)) ?? 0) <= now - DAY)
    for (const p of due.slice(0, AT_ONCE)) { seen.set(key(p), now); await week.card(p) }
    if (due.length <= AT_ONCE) next = now + HOUR
  }
}

/** Pairs of which one is new, the newer first. */
function doubles(added: readonly NoteDb[], all: readonly NoteDb[]): string[][] {
  const out = new Map<string, string[]>()
  for (const n of added) {
    const keys = new Set((n.sound ?? '').split(' '))
    // Only those that share a sound with it are read closely.
    const like = all.filter((o) => o.id !== n.id && place(o) === place(n) && (o.sound ?? '').split(' ').some((k) => k.length > 2 && keys.has(k)))
    for (const o of like.filter((x) => sameFact(n.text, x.text) || nearNotes(n.topic, n.text, [x]).length > 0)) {
      const pair = [n, o].sort((a, b) => b.changedAt.getTime() - a.changedAt.getTime() || (a.id < b.id ? -1 : 1)).map((x) => x.id)
      out.set([...pair].sort().join(' '), pair)
    }
  }
  return [...out.values()]
}

async function endOlder(q: Query, who: Person, [newer, older]: readonly string[], now: Date): Promise<boolean> {
  const both = await q(`SELECT n."id" FROM "CoworkerNote" n WHERE ${THEIRS} AND n."status" = 'kept' AND n."id" = ANY($3::text[]) FOR UPDATE OF n`, who.orgId, who.userId, [newer!, older!])
  return both.length === 2 && endNote(q, who, older!, now, { by: newer! })
}
