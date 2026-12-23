/**
 * One small card a week about the person's own notes, with at most three questions (M13). Made by code: notes called
 * wrong twice, notes whose day has passed, two that say the same, and notes nobody used for half a year. Nothing changes
 * without a press, and each question is asked once, ever.
 */
import { randomUUID } from 'node:crypto'

import type { CoworkerDb, Query } from './db'
import { dayOf, showDay } from './memory-dates'
import { nearNotes, sameFact } from './memory-near'
import { memoryOn, TOO_WRONG, type NoteDb, type Notes } from './notes'
import type { Person } from './passkeys'
import { appendRecord } from './record'

export type WeekKind = 'wrong' | 'ended' | 'same' | 'unused'
export type WeekAnswer = 'forget' | 'keep' | /** Only for `ended`: it is true again, without an end. */ 'still-true' | /** Only for `same`: the older one ends, the newer one stays. */ 'one'
export interface WeekAsk { id: string; kind: WeekKind; question: string; notes: Array<{ id: string; topic: string; text: string; saidOn: string; until: string | null }>; answers: WeekAnswer[] }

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
const OWN = `"organizationId" = $1 AND "userId" = $2 AND "scope" = 'me' AND "kind" = 'fact'`

export class MemoryWeek {
  private readonly now: () => number
  constructor(private readonly cfg: { db: CoworkerDb; notes: Notes; now?: () => number }) { this.now = cfg.now ?? Date.now }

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
      return this.shown(q, who, made)
    })
  }

  async answer(who: Person, id: string, answer: WeekAnswer): Promise<boolean> {
    const ask = await this.cfg.db.tx(async (q) => {
      const [a] = await q<AskDb>(`SELECT * FROM "CoworkerMemoryAsk" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3 AND "answer" IS NULL FOR UPDATE`, who.orgId, who.userId, id)
      if (!a || !ANSWERS[a.kind].includes(answer)) return null
      const now = new Date(this.now())
      if (answer === 'one' && !(await endOlder(q, who, a.notes, now))) return null
      if (answer === 'still-true' && !(await goesOn(q, who, a.notes[0]!, now))) return null
      await q(`UPDATE "CoworkerMemoryAsk" SET "answer" = $3 WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, id, answer)
      return a
    })
    if (!ask) return false
    if (ask.kind === 'wrong' && answer === 'keep') await this.cfg.notes.markRight(who, ask.notes[0]!)
    return answer === 'forget' ? this.cfg.notes.remove(who, ask.notes[0]!) : true
  }

  private async find(q: Query, who: Person, had: readonly AskDb[], since: Date, now: Date): Promise<Array<{ kind: WeekKind; notes: string[] }>> {
    const kept = await q<NoteDb & { createdAt: Date }>(`SELECT * FROM "CoworkerNote" WHERE ${OWN} AND "status" = 'kept' ORDER BY "createdAt" DESC, "id" LIMIT 500`, who.orgId, who.userId)
    const ended = await q<NoteDb>(
      `SELECT * FROM "CoworkerNote" n WHERE ${OWN} AND "status" = 'old' AND "endedBy" = 'its-date' AND "changedAt" > $3::timestamptz AND NOT EXISTS (SELECT 1 FROM "CoworkerNote" l WHERE l."organizationId" = $1 AND l."userId" = $2 AND l."scope" = 'me' AND l."kind" = 'fact' AND l."status" = 'kept' AND lower(l."topic") = lower(n."topic")) ORDER BY "changedAt" DESC, "id" LIMIT 10`,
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
    const asked = new Set(had.map((a) => `${a.kind} ${a.notes.join(' ')}`))
    return found.filter((c) => !asked.has(`${c.kind} ${c.notes.join(' ')}`)).slice(0, MOST)
  }

  /** With the words as they are now. A note that is gone takes its question with it. */
  private async shown(q: Query, who: Person, asks: readonly AskDb[]): Promise<WeekAsk[]> {
    const rows = await q<NoteDb>(`SELECT * FROM "CoworkerNote" WHERE ${OWN} AND "id" = ANY($3::text[]) AND ("status" = 'kept' OR "endedBy" IS NOT NULL)`, who.orgId, who.userId, asks.flatMap((a) => a.notes))
    return [...asks].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || (a.id < b.id ? -1 : 1)).flatMap((a) => {
      const notes = a.notes.map((id) => rows.find((n) => n.id === id && (n.status === 'kept') === (a.kind !== 'ended'))).filter((n) => n !== undefined)
      if (notes.length < a.notes.length) return []
      return [{ id: a.id, kind: a.kind, question: QUESTION[a.kind], answers: ANSWERS[a.kind], notes: notes.map((n) => ({ id: n.id, topic: n.topic, text: n.text, saidOn: showDay(dayOf(n.saidAt ?? n.changedAt)), until: n.trueUntil ? showDay(dayOf(n.trueUntil)) : null })) }]
    })
  }
}

/** Pairs of which one is new, the newer first. */
function doubles(added: readonly NoteDb[], all: readonly NoteDb[]): string[][] {
  const out = new Map<string, string[]>()
  for (const n of added) {
    const keys = new Set((n.sound ?? '').split(' '))
    // Only those that share a sound with it are read closely.
    const like = all.filter((o) => o.id !== n.id && (o.sound ?? '').split(' ').some((k) => k.length > 2 && keys.has(k)))
    for (const o of like.filter((x) => sameFact(n.text, x.text) || nearNotes(n.topic, n.text, [x]).length > 0)) {
      const pair = [n, o].sort((a, b) => b.changedAt.getTime() - a.changedAt.getTime() || (a.id < b.id ? -1 : 1)).map((x) => x.id)
      out.set([...pair].sort().join(' '), pair)
    }
  }
  return [...out.values()]
}

async function endOlder(q: Query, who: Person, [newer, older]: readonly string[], now: Date): Promise<boolean> {
  const both = await q(`SELECT "id" FROM "CoworkerNote" WHERE ${OWN} AND "status" = 'kept' AND "id" = ANY($3::text[]) FOR UPDATE`, who.orgId, who.userId, [newer!, older!])
  if (both.length < 2) return false
  await q(`UPDATE "CoworkerNote" SET "status" = 'old', "endedBy" = $4, "trueUntil" = GREATEST(COALESCE("trueFrom", $5::date), $5::date), "changedAt" = $6::timestamptz WHERE ${OWN} AND "id" = $3`, who.orgId, who.userId, older!, newer!, dayOf(now), now.toISOString())
  await appendRecord(q, { orgId: who.orgId, event: 'note-ended', jobId: null, actorId: who.userId, summary: 'own memory' }, now)
  return true
}

async function goesOn(q: Query, who: Person, id: string, now: Date): Promise<boolean> {
  const rows = await q(
    `UPDATE "CoworkerNote" n SET "status" = 'kept', "endedBy" = NULL, "trueUntil" = NULL, "changedAt" = $4::timestamptz WHERE ${OWN} AND "id" = $3 AND "status" = 'old' AND "endedBy" = 'its-date'
       AND NOT EXISTS (SELECT 1 FROM "CoworkerNote" l WHERE l."organizationId" = $1 AND l."userId" = $2 AND l."scope" = 'me' AND l."kind" = 'fact' AND l."status" = 'kept' AND lower(l."topic") = lower(n."topic")) RETURNING "id"`, who.orgId, who.userId, id, now.toISOString())
  if (rows.length === 0) return false
  await appendRecord(q, { orgId: who.orgId, event: 'note-kept', jobId: null, actorId: who.userId, summary: 'own memory' }, now)
  return true
}
